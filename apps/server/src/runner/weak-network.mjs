import { DT } from '../../../../packages/shared/src/runner/protocol/index.mjs';
import { tuning as cfg, baselineId } from '../../../../packages/shared/src/runner/weak-network.mjs';

const p95 = samples => samples.map(s=>s.rtt).sort((a,b)=>a-b)[Math.ceil(samples.length*.95)-1];
const tier = ms => Math.min(cfg.cap, Math.ceil(ms/cfg.tier)*cfg.tier);

export class Link {
  flights = new Map();
  samples = [];
  late = [];
  next = 0;
  fastUntil = 0;
  thinUntil = 0;

  action(now, lateMs) {
    if (lateMs == null) {
      this.previousLate = undefined;
      return false;
    }
    const consecutive = now-this.previousLate <= cfg.pair;
    this.previousLate = now;
    this.late = this.late.filter(t=>now-t<=cfg.triple);
    this.late.push(now);
    return consecutive || this.late.length >= 3;
  }

  quality(now, budget) {
    const window = this.samples.filter(s=>now-s.time<=cfg.stable);
    const latest = window.at(-1);
    if (!latest || now-latest.time>cfg.fresh || p95(window)/2+cfg.margin>budget) return false;
    const offsets = window.map(s=>s.offset).sort((a,b)=>a-b);
    const mid = offsets.length >> 1;
    const median = (offsets[mid]+offsets[(offsets.length-1)>>1])/2;
    return Math.abs(latest.offset-median)<=cfg.deviation &&
      window.slice(-cfg.uplinks).every(s=>s.up>=0 && s.up+cfg.uplinkMargin<=budget);
  }

  // A new baseline and the 3 s observation window are not link failures.
  // Report a role only when probes provide evidence of a problem.
  impaired(now,budget) {
    if (this.first == null) return false;
    if (now-(this.last ?? this.first)>cfg.fresh) return true;
    if (this.samples.length<cfg.uplinks) return false;
    return !this.quality(now,budget);
  }

  stable(now) {
    return now-this.goodSince>=cfg.stable &&
      this.samples.filter(s=>s.time>=this.goodSince && now-s.time<=cfg.stable).length>=cfg.samples;
  }
}

// Runs on the room's serial command/tick loop. Never advances game time.
export class Network {
  generation = 0;
  version = 0;
  planVersion = 0;
  serial = 0;
  weak = false;

  constructor(room,send) {
    this.room = room;
    this.send = send;
  }

  fields() {
    return {generation:this.generation, budgetVersion:this.version, weak:this.weak,
      pauseReason:this.reason, baseline:this.baseline, planVersion:this.planVersion,
      plan:this.plan, committed:this.committed};
  }

  start() {
    for (const seat of this.room.seats) seat.link = new Link();
  }

  burst(seat,now) {
    const link = seat.link;
    if (now>=link.fastUntil) {
      link.next = now;
      this.send(seat.ws,{type:'recalibrate',round:this.room.round,generation:this.generation});
    }
    link.fastUntil = now+cfg.burst;
  }

  raise(seat,now,target,reason) {
    const r = this.room;
    const old = r.waitMs;
    const next = Math.max(old,tier(target));
    if (next===old && this.weak) {
      if (reason==='late') for (const s of r.seats) s.link.goodSince = undefined;
      return;
    }
    if (next>old) {
      this.version++;
      r.waitMs = next;
    }
    this.weak = true;
    for (const s of r.seats) {
      s.link.goodSince = undefined;
      s.link.next = Math.min(s.link.next,now+cfg.fast);
      s.link.fastUntil = now+cfg.burst;
    }
    const change = {type:'budget',round:r.round,...this.fields(),old,waitMs:next,
      tick:r.tick,effectiveTick:r.tick+1,now,reason,source:seat.role};
    r.log.add('BUDGET',change);
    r.broadcast(change);
    r.broadcast(r.snap());
  }

  action(seat,now,lateMs) {
    if (seat.link.action(now,lateMs)) return this.pause('late',now);
    if (lateMs == null) return;
    this.burst(seat,now);
    const budget = this.room.waitMs;
    this.raise(seat,now,Math.max(budget+cfg.tier,budget+lateMs+cfg.uplinkMargin),'late');
  }

  reply(seat,m,now) {
    const r = this.room, l = seat.link;
    if (!l || m.round!==r.round || m.generation!==this.generation || m.role!==seat.role ||
        l.flights.get(m.id)!==m.at || !Number.isFinite(m.at)) return;
    l.flights.delete(m.id);
    const rtt = now-m.at;
    if (rtt>=cfg.timeout) return r.log.add('PROBE_TIMEOUT',{role:seat.role,id:m.id,rtt});
    if (!Number.isFinite(m.local) || !Number.isFinite(m.corrected)) return;
    // Quantized browser clocks can make sub-ms local round trips appear
    // slightly negative. Keep the real quality limits for all other samples.
    const up = now-m.corrected;
    const sample = {time:now,rtt,offset:m.at+rtt/2-m.local,
      up:rtt<2 && up<0 && up>-1 ? 0 : up};
    r.log.add('PROBE',{...sample,role:seat.role,id:m.id,generation:this.generation});
    if (r.phase==='running' && now-(l.last ?? l.first)>=cfg.timeout) return this.pause('timeout',now);
    if (now-l.last>cfg.fresh) l.goodSince = undefined;
    l.last = now;
    l.samples = l.samples.filter(s=>now-s.time<=cfg.stable);
    l.samples.push(sample);
    if (rtt/2+cfg.margin>r.waitMs) {
      this.burst(seat,now);
      if (now-l.over<=cfg.pair) {
        const recent = l.samples.filter(s=>now-s.time<=cfg.pair).slice(-cfg.recent);
        this.raise(seat,now,p95(recent)/2+cfg.reserve,'rtt');
        // Thin only routine snapshots to this peer when even the maximum
        // budget cannot cover repeated RTT samples. Never defer inputs or ACKs.
        if (rtt/2+cfg.margin>cfg.cap && recent.filter(s=>s.rtt/2+cfg.margin>cfg.cap).length>=2)
          l.thinUntil=now+cfg.stable;
      }
      l.over = now;
    } else l.over = undefined;
    // P95 sees intermittent spikes that the running consecutive-pair rule
    // cannot catch. Negotiate headroom while frozen, never relax resume checks.
    if (r.phase==='paused' && r.waitMs<cfg.cap &&
        (rtt/2+cfg.margin>r.waitMs || sample.up+cfg.uplinkMargin>r.waitMs)) {
      const recent=l.samples.filter(s=>now-s.time<=cfg.pair).slice(-cfg.recent);
      const over=recent.filter(s=>s.rtt/2+cfg.margin>r.waitMs || s.up+cfg.uplinkMargin>r.waitMs);
      if (over.length>=2) {
        const target=Math.max(p95(recent)/2+cfg.reserve,...over.map(s=>s.up+cfg.uplinkMargin));
        this.raise(seat,now,target,'recovery');
      }
    }
    if (!l.quality(now,r.waitMs)) {
      l.goodSince = undefined;
      if (this.plan) this.cancel('quality',now);
    } else l.goodSince ??= now;
  }

  pause(reason,now) {
    const r = this.room;
    if (r.phase!=='running') return;
    r.phase = 'paused';
    r.frozenAt = r.state.t;
    // Repeat only the cancellation ledger on reconnect, never the old commands.
    this.voided = r.pending.map(({generation,role,seq})=>({generation,role,seq}));
    for (const input of r.pending.splice(0)) {
      const seat = r.seats.find(s=>s.role===input.role);
      r.receipt(seat,input,'rejected','pause-void');
    }
    this.generation++;
    this.reason = reason;
    this.committed = undefined;
    this.start();
    for (const s of r.seats) {
      s.lastAt = r.frozenAt;
      s.receipts.clear();
    }
    this.baseline = baselineId(r.snap(),r.layout.digest);
    r.log.add('FREEZE',{reason,now,...this.fields(),tick:r.tick,eventId:r.eventId});
    r.notify();
  }

  cancel(reason,now) {
    if (!this.plan) return;
    this.plan = undefined;
    this.planVersion++;
    for (const s of this.room.seats) {
      const l = s.link;
      l.goodSince = l.confirmed = undefined;
      l.samples = [];
      l.flights.clear();
    }
    this.room.log.add('CANCEL',{reason,now,planVersion:this.planVersion});
    this.room.notify();
  }

  confirm(seat,m,now) {
    const r = this.room;
    if (r.phase!=='paused' || m.round!==r.round || m.generation!==this.generation ||
        m.role!==seat.role || m.tick!==r.tick || m.baseline!==this.baseline ||
        m.layout!==r.layout.digest) return;
    if (m.type==='baselineAck') seat.link.aligned = true;
    else if (this.plan && seat.link.aligned && m.planVersion===this.planVersion &&
        m.resumeAt===this.plan.resumeAt && now<=this.plan.countAt) seat.link.confirmed = true;
  }

  advance(now) {
    const r = this.room;
    const paused = r.phase==='paused';
    let ready = true;
    for (const s of r.seats) {
      const l = s.link;
      if (!s.ws) { ready = false; continue; }
      for (const [id,at] of l.flights) if (now-at>=cfg.timeout) {
        l.flights.delete(id);
        r.log.add('PROBE_TIMEOUT',{role:s.role,id,at,now});
      }
      if (!paused && now-(l.last ?? l.first)>=cfg.timeout) return this.pause('timeout',now);
      // Send another probe before the two-second deadline after a missed
      // reply. Do not change the timeout, in-flight bound or late counters.
      if (!paused && now-(l.last ?? l.first)>=cfg.fresh && now>=l.fastUntil)
        this.burst(s,now);
      if (now>=l.next && l.flights.size<cfg.inFlight) {
        const id = ++this.serial;
        l.first ??= now;
        l.next = now+(paused || this.weak || now<l.fastUntil ? cfg.fast : cfg.regular);
        l.flights.set(id,now);
        this.send(s.ws,{type:'probe',id,at:now,role:s.role,round:r.round,generation:this.generation});
        if (paused || (this.weak && now>=l.thinUntil)) this.send(s.ws,r.snap());
      }
      if (now-l.last>cfg.fresh || (this.plan && !l.quality(now,r.waitMs))) l.goodSince = undefined;
      if (!l.stable(now) || (paused && !l.aligned)) ready = false;
    }
    if (!paused) {
      if (this.weak && ready) {
        this.weak = false;
        r.broadcast(r.snap());
      }
      return;
    }
    if (!ready) return this.cancel('unstable',now);
    if (!this.plan) {
      const countAt = now+cfg.distribute;
      this.plan = {version:++this.planVersion,countAt,resumeAt:countAt+cfg.countdown};
      return r.notify();
    }
    if (now>=this.plan.countAt && !r.seats.every(s=>s.link.confirmed)) return this.cancel('ack',now);
    if (now<this.plan.resumeAt) return;
    // If the tick loop stalled past the anchor, do not simulate missed wall time.
    if (now-this.plan.resumeAt>DT) return this.cancel('missed-anchor',now);
    r.start = this.plan.resumeAt-r.frozenAt;
    this.voided = undefined;
    this.committed = this.planVersion;
    this.plan = this.reason = this.baseline = undefined;
    this.weak = false;
    r.log.add('RESUME',{generation:this.generation,planVersion:this.planVersion,now,tick:r.tick,start:r.start});
    r.phase = 'running';
    r.notify();
  }
}
