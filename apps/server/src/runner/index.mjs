// V0.3 isolated, single-process authoritative rooms. Only the server commits events.
import { tuning } from '../../../../packages/shared/src/runner/weak-network.mjs';
import { Network, Link } from './weak-network.mjs';
import { RoomLog } from './diagnostics/index.mjs';
import { guard } from '../../../../packages/shared/src/runner/diagnostics/index.mjs';
import { randomUUID } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { createRun, step } from '../../../../packages/shared/src/runner/sim/index.mjs';
import { getLayout } from '../../../../packages/shared/src/runner/levels/index.mjs';

import { DT, controls, PATH, validCode, snapshotEncoder } from '../../../../packages/shared/src/runner/protocol/index.mjs';
const clock = () => performance.now();

const canPrepare = phase => ['waiting', 'won', 'lost'].includes(phase);

export function waitSteps(a, b) {
  const p95 = xs => [...xs].sort((x,y) => x-y)[Math.ceil(xs.length*.95)-1];
  // BUG-002: above 350 ms the midpoint leaves <25 ms in the 200 ms
  // budget. Require repeated evidence on the same link, even if the other
  // endpoint is still warming up. Reserve 100 ms for jitter and round up
  // to 50 ms tiers (3 ticks), with a hard ceiling of 400 ms.
  const slow = [a,b].filter(xs => xs.length >= 3 && xs.filter(ms => ms > 350).length >= 2);
  if (slow.length) {
    const transit = Math.max(...slow.map(p95)) / 2;
    return Math.min(24, 3 * Math.ceil((transit + 100) / 50));
  }
  if (Math.min(a.length, b.length) < 3) return 8;
  const rtt = Math.max(p95(a), p95(b));
  return rtt <= 60 ? 3 : rtt <= 120 ? 5 : rtt <= 200 ? 8 : 12;
}

const codecs=new WeakMap();
function send(ws, message) {
  if (ws?.readyState !== WebSocket.OPEN) return;
  if (ws.bufferedAmount > 512 * 1024) return ws.terminate();
  const encode=codecs.get(ws);
  ws.send(JSON.stringify(encode?encode(message):message));
}

function detachRelay(seat) {
  seat.relayKey = null;
  seat.relay?.close();
  seat.relay = null;
}

export class Room {
  constructor({code, mode, gap}) {
    this.code = code;
    this.mode = ['sample','drill','full'].includes(mode) ? mode : 'full';
    this.gap = gap === 2.16 ? gap : 2.70;
    this.layout = getLayout(this.mode, this.gap);
    this.seats = [];
    this.round = 0;
    this.revision = 0;
    this.phase = 'waiting';
    this.reset();
    this.log = guard(new RoomLog(this));
  }

  reset() {
    this.net = new Network(this,send);
    this.state = createRun(this.mode, this.gap);
    this.start = 0;
    this.waitMs = DT * 8;
    this.pending = [];
    this.eventId = this.tick = 0;
    this.recentRewards=[];
    this.log?.restart();
    this.last = {A:0,B:0};
    this.ack = {A:0,B:0};
    this.executedAt = {A:0,B:0};
    for (const seat of this.seats) {
      seat.receipts.clear();
      seat.lastAt = 0;
    }
  }

  broadcast(msg) {
    for (const seat of this.seats) send(seat.ws, msg);
  }

  snap() {
    const {round,start,phase,state,tick,eventId,waitMs,ack,last,pending,executedAt} = this;
    const now=clock();
    const unstable=phase==='paused' ? this.seats.filter(s=>!s.ws ||
      s.link?.impaired(now,waitMs)).map(s=>s.role).join('') : undefined;
    // WebSocket ordering covers the active stream. A new connection gets
    // recent missed cues along with the frozen ledger, never a second credit.
    const cues=phase==='paused' && state.rewards ?
      this.recentRewards.filter(c=>state.t-c.event.at<1200) : undefined;
    return {type:'snap',unstable,cues,...this.net.fields(),round,start,phase,state,tick,eventId,waitMs,ack,last,pending,executedAt,now};
  }

  notify(peerLeft=false) {
    this.log.phase();
    const {code,mode,gap,round,phase,layout,start,waitMs} = this;
    const players = this.seats.filter(s => s.ws).length;
    for (const seat of this.seats) {
      send(seat.ws, {type:'info',peerLeft:peerLeft||undefined,...this.net.fields(),voided:this.net.voided,code,mode,gap,round,phase,layout,start,waitMs,players,
        revision:this.revision,requestId:seat.requestId,ready:seat.ready, otherReady:this.seats.some(s => s !== seat && s.ready),
        role:seat.role,token:seat.token,relayKey:seat.relayKey,now:clock()});
    }
    this.broadcast(this.snap());
  }

  join(ws, token, relay = false) {
    let seat = this.seats.find(s => s.token === token);
    if (!seat) {
      // An offline lobby player may reconnect until someone fills the vacancy.
      // A live or frozen run, however, is reserved for its two original tokens.
      if (token || !canPrepare(this.phase)) return;
      const vacant = this.seats.find(s => !s.ws);
      if (vacant) this.disconnect(vacant,true);
      if (this.seats.length >= 2) return;
      seat = {role:this.seats.some(s => s.role === 'A') ? 'B':'A',
        ready:false,token:randomUUID(),receipts:new Map(),lastAt:0};
      this.seats.push(seat);
    }
    const old = seat.ws;
    detachRelay(seat);
    // Per-primary, receive-only capability, distinct from the reconnect token.
    if (relay) seat.relayKey = randomUUID();
    seat.ws = ws;
    this.revision++;
    seat.requestId = 0;
    old?.close(4001, 'replaced');
    seat.samples = [];
    if (this.phase === 'running') {
      this.net.pause('reconnect',clock());
      return seat;
    }
    if (this.phase === 'paused') {
      seat.link = new Link();
      this.net.cancel('reconnect',clock());
    }
    this.notify();
    return seat;
  }

  disconnect(seat, leave) {
    // Expiry and lobby replacement also release seats, but only an explicit
    // leave has a current primary socket. Never label a timeout as a choice.
    const peerLeft = leave && !!seat.ws && !canPrepare(this.phase);
    this.log.add('DISCONNECT',{role:seat.role,leave});
    this.log.detach(seat);
    detachRelay(seat);
    seat.ws = null;
    seat.offlineSince = clock();
    for (const s of this.seats) s.ready = false;
    if (leave) {
      this.seats.splice(this.seats.indexOf(seat),1);
      this.round++;
      this.phase = 'waiting';
      this.reset();
    } else if (this.phase === 'countdown') {
      this.phase = 'waiting';
    } else if (this.phase === 'running') {
      return this.net.pause('disconnect',clock());
    } else if (this.phase === 'paused') {
      this.net.cancel('disconnect',clock());
    }
    this.notify(peerLeft);
  }

  command(seat, m) {
    if (m.type === 'baselineAck' || m.type === 'planAck') return this.net.confirm(seat,m,clock());
    if (m.type === 'clockConflict' && this.phase === 'running' && m.round===this.round &&
        m.generation===this.net.generation) return this.net.burst(seat,clock());
    if (m.type === 'input') return this.input(seat,m);
    if (m.type === 'sync') return send(seat.ws,this.snap());
    if (!['swap','ready','cancelReady'].includes(m.type)) return;
    const reject = reason => {
      send(seat.ws,{type:'roomRejected',reason,requestId:m.requestId});
      if (canPrepare(this.phase)) this.notify();
    };
    if (!canPrepare(this.phase)) return reject('phase');
    if (!Number.isSafeInteger(m.requestId) || m.requestId <= seat.requestId) return reject('duplicate');
    seat.requestId = m.requestId;
    if (m.round !== this.round || m.revision !== this.revision ||
        m.layout?.digest !== this.layout.digest) return reject('stale');
    if (this.seats.length !== 2 || !this.seats.every(s=>s.ws)) return reject('offline');
    if (m.type === 'swap') {
      if (this.seats.some(s=>s.ready)) return reject('locked');
      this.revision++;
      for (const s of this.seats) s.role = s.role === 'A' ? 'B':'A';
    } else if (m.type === 'cancelReady') {
      if (!seat.ready) return reject('not-ready');
      seat.ready = false;
    } else if (m.type === 'ready') {
      seat.ready = true;
      if (this.seats.length === 2 && this.seats.every(s => s.ws && s.ready)) {
        this.round++;
        this.reset();
        this.start = clock()+3000;
        this.phase = 'countdown';
      }
    } else return;
    this.notify();
  }

  receipt(seat, input, status, reason, lateMs) {
    const {round,seq,role,generation} = input;
    const ack = {type:'ack',generation,round,seq,role,status,reason,lateMs,
      ...input.timing, effectiveAt:status === 'rejected' ? null : input.at,
      tick:this.tick, sealedThrough:this.state.t, waitMs:this.waitMs};
    if (reason!=='phase' && generation === this.net.generation && round === this.round &&
        role === seat.role && Number.isSafeInteger(seq)) {
      seat.receipts.set(seq,ack);
      if (seat.receipts.size > 512) seat.receipts.delete(seat.receipts.keys().next().value);
    }
    this.log.ack(seat,ack);
    send(seat.ws,ack);
  }

  input(seat,{role,round,seq,at,action,generation=0}) {
    const wall = clock();
    const now = this.phase==='paused' ? this.frozenAt : wall-this.start;
    this.log.input(seat,role,seq,action,at);
    const input = {role,round,seq,at,action,generation,
      timing:{receivedGameTime:now, sealedOnArrival:this.state.t}};
    const reject = (reason,late) => this.receipt(seat,input,'rejected',reason,late);
    if (round !== this.round) return reject('round');
    if (role !== seat.role) return reject('role');
    if (generation !== this.net.generation) return reject('generation');
    if (seat.receipts.has(seq)) return send(seat.ws,seat.receipts.get(seq));
    if (this.phase !== 'running') return reject('phase');
    if (!controls[role].includes(action)) return reject('action');
    if (!Number.isSafeInteger(seq) || seq <= this.last[role]) return reject('seq');
    if (!Number.isFinite(at) || at < 0 || at > now+DT) {
      this.net.burst(seat,wall);
      return reject('clock');
    }
    if (generation && at<=this.frozenAt) return reject('generation');
    if (at < this.state.t || (this.tick > 0 && at === this.state.t)) {
      const late = this.state.t-at;
      reject('late',late);
      // Never let an out-of-order timestamp or an evicted duplicate trip protection.
      if (at>=seat.lastAt && seq>(seat.link.seen ?? 0)) {
        seat.link.seen = seq;
        this.net.action(seat,wall,late);
      }
      return;
    }
    if (at < seat.lastAt) return reject('order');
    if (seq<=(seat.link.seen ?? 0)) return reject('seq');
    seat.link.seen = seq;
    this.net.action(seat,wall);
    input.at = seat.lastAt = Math.min(now,at);
    const previousSeq = this.last[role];
    this.last[role] = seq;
    this.pending.push(input);
    this.pending.sort((a,b) => a.at-b.at);
    const accepted = {type:'input',...input};
    this.broadcast(accepted);
    // Only the validated edge races the snapshot stream. ACKs, collisions,
    // final results and recovery remain ordered on the primary socket.
    if (this.waitMs>200 || this.net.weak) {
      const other = this.seats.find(s=>s!==seat);
      send(other?.relay,{...accepted,previousSeq});
    }
    this.receipt(seat,input,'received');
  }

  advance(now) {
    if (this.phase === 'countdown' && now >= this.start) {
      this.waitMs = waitSteps(...this.seats.map(s => s.samples)) * DT;
      this.net.start();
      this.phase = 'running';
      this.notify();
    }
    // Expiry is a chance to check recovery, not evidence of recovery.
    // Keep BOTH the periodic and probe paths thin until this seat has
    // enough recent healthy measurements. Other seats are independent.
    if (this.phase==='running') for (const {link} of this.seats) {
      if (!link.thinUntil || now<link.thinUntil) continue;
      const recent=link.samples.filter(s=>now-s.time<=tuning.stable);
      link.thinUntil=recent.length>=tuning.samples && link.quality(now,this.waitMs)
        ? 0 : now+tuning.fast;
    }
    if (this.phase==='paused' || this.phase==='running') this.net.advance(now);
    if (this.phase !== 'running') return;
    const target = Math.max(this.tick,Math.floor((now-this.start-this.waitMs)/DT));
    const previous = this.tick;
    while (this.tick < target) {
      const end = ++this.tick * DT;
      const batch = [];
      while (this.pending.length && this.pending[0].at <= end) batch.push(this.pending.shift());
      const events = step(this.state,end-this.state.t,batch,undefined,this.log.before(batch));
      for (const input of batch) {
        const seat = this.seats.find(s => s.role === input.role);
        this.ack[input.role] = input.seq;
        this.executedAt[input.role] = input.at;
        const buffered = input.role === 'B' && events.some(e =>
          Math.abs(e.at-input.at) < 1e-7 && e.type === (input.action === 'up' ? 'buffer' : 'extend'));
        this.receipt(seat,input,buffered ? 'buffered' : 'executed');
      }
      this.log.after(events);
      for (const event of events) {
        const eventId=++this.eventId;
        if(event.key) {
          this.recentRewards.push({eventId,event});
          if(this.recentRewards.length>32) this.recentRewards.shift();
        }
        this.broadcast({type:'event',generation:this.net.generation,round:this.round,eventId,event});
      }
      if (this.state.status !== 'running') {
        this.phase = this.state.status;
        for (const s of this.seats) s.ready = false;
        this.pending = [];
        return this.notify();
      }
    }
    if ((previous >> 1) !== (this.tick >> 1)) {
      const snap = this.snap();
      for (const seat of this.seats) {
        if (now < seat.link.thinUntil && Math.floor(previous/6) === Math.floor(this.tick/6)) continue;
        send(seat.ws,snap);
      }
    }
  }
}

export function attachRunner(httpServer) {
  const wss = new WebSocketServer(httpServer ? {server:httpServer,path:PATH,maxPayload:8192} : {noServer:true,maxPayload:8192});
  const rooms = new Map();
  wss.on('connection', ws => {
    let room, seat, diagnostic, relayOwner;
    let lastPong = clock(), sentAt = -1, count = 0, since = lastPong;
    // Gateways can answer WS control frames themselves. Keep the heartbeat
    // for liveness, but measure the simulation budget on the game path.
    let sampleRound = -1, lastSync;
    const warmup = new Set();
    function probe() {
      const now = clock();
      if (now-lastPong > 5000) return ws.terminate();
      if (ws.readyState !== WebSocket.OPEN) return;
      if (sentAt < 0) {
        sentAt = now;
        ws.ping(String(sentAt));
      }
      if (seat?.ws !== ws || room.phase==='running' || room.phase==='paused') return;
      if (sampleRound!==room.round) {
        // Retain the v1.3 initial warm-up. A retry needs a new sample set.
        if (room.round>1) seat.samples = [];
        sampleRound = room.round;
        warmup.clear();
      }
      // During the three-second countdown a slow transport pong must not
      // suppress application samples needed to select the initial budget.
      for (const at of warmup) if (now-at>=tuning.timeout) warmup.delete(at);
      if (warmup.size < (room.phase==='countdown' ? tuning.inFlight : 1)) {
        warmup.add(now);
        send(ws,{type:'probe',at:now});
      }
    }
    ws.on('pong', data => {
      if (sentAt < 0 || data.toString() !== String(sentAt)) return;
      lastPong = clock();
      sentAt = -1;
    });
    const heartbeat = setInterval(probe,400);
    const deadline = setTimeout(() => ws.terminate(),10000);
    ws.on('error', () => ws.terminate());
    function depart(leave) {
      if (seat?.ws !== ws) return;
      room.disconnect(seat,leave);
      if (canPrepare(room.phase) && !room.seats.some(s=>s.ws)) rooms.delete(room.code);
    }
    ws.on('close', () => {
      clearTimeout(deadline);
      clearInterval(heartbeat);
      if (relayOwner?.relay===ws) relayOwner.relay = null;
      depart(false);
    });
    ws.on('message', data => {
      const now = clock();
      if (now-since > 1000) { since = now; count = 0; }
      if (++count > 120) return ws.close(1008,'rate');
      let m;
      try { m = JSON.parse(data.toString()); }
      catch { return ws.close(1007,'json'); }
      if (!m || typeof m.type !== 'string') return;
      if (relayOwner) return ws.close(1008,'receive only');
      if (diagnostic) return room.log.message(diagnostic,ws,m);
      if (!seat && m.type==='relay') {
        const candidate = rooms.get(m.code)?.seats.find(s=>s.relayKey && s.relayKey===m.key);
        if (!candidate || candidate.ws?.readyState!==WebSocket.OPEN || candidate.relay)
          return ws.close(1008);
        clearTimeout(deadline);
        relayOwner = candidate;
        candidate.relay = ws;
        candidate.relayKey = null;
        return;
      }
      if (!seat && m.type === 'diagConnect') {
        room = rooms.get(m.code);
        diagnostic = room?.log.bind(ws,m.key);
        if (!diagnostic) return ws.close(1008);
        clearTimeout(deadline);
        return;
      }
      if (m.type === 'ping') return send(ws,{type:'pong',at:m.at,now});
      if (!seat) {
        if (m.type !== 'join' || typeof m.code !== 'string' || !validCode(m.code)) {
          send(ws,{type:'error',message:'请输入六位房间号'});
          return ws.close(1008);
        }
        room = rooms.get(m.code);
        // Resolve and claim the seat in one synchronous turn. Fresh invitations
        // may replace a fully offline run, but reconnects never create a room.
        if (!m.token) {
          const empty = room && !room.seats.some(s=>s.ws);
          if (room && m.intent==='create') {
            send(ws,{type:'error',message:'房间号已占用，请重新创建'});
            return ws.close(1008);
          }
          if (!room || empty) {
            if (!room && rooms.size >= 256) {
              send(ws,{type:'error',message:'房间数量已达上限，请稍后再试'});
              return ws.close(1008);
            }
            room = new Room(m);
            rooms.set(m.code,room);
          }
        }
        if(m.snapshotRefs===1) codecs.set(ws,snapshotEncoder());
        seat = room?.join(ws,m.token,m.relay===true);
        if (!seat) {
          const protectedRun = room?.phase==='paused' && room.seats.some(s=>!s.ws);
          send(ws,{type:'error',message:m.token?'重连已过期，请重新加入':
            protectedRun?'对局暂停中，正在等待原队友重连':'房间已满，请换一个房间号'});
          return ws.close(1008);
        }
        clearTimeout(deadline);
        room.log.enable(seat,m.diagnostics===true);
        room.log.add(m.token?'RECONNECT':'JOIN',{role:seat.role});
        probe();
        return;
      }
      if (seat.ws !== ws) return;
      if (m.type === 'probe') {
        if (room.phase==='running' || room.phase==='paused') return room.net.reply(seat,m,now);
        if (sampleRound!==room.round || !warmup.delete(m.at) || now-m.at>=tuning.timeout) return;
        seat.samples.push(now-m.at);
        if (seat.samples.length > 30) seat.samples.shift();
        return;
      }
      if (m.type === 'leave') {
        depart(true);
        return ws.close();
      }
      if (m.type==='sync') {
        // Old clients can request a full reset for every queued snapshot.
        // Coalesce only explicit duplicate requests on this socket, never
        // normal snapshots, generation changes, or another player's sync.
        const scope=[room.round,room.net.generation,room.phase,room.net.planVersion,room.net.version].join('/');
        if (lastSync?.scope===scope && now-lastSync.at<tuning.fresh) return;
        lastSync={scope,at:now};
        if (codecs.has(ws)) codecs.set(ws,snapshotEncoder());
      }
      if (room.phase === 'countdown') room.advance(now);
      room.command(seat,m);
    });
  });

  const timer = setInterval(() => {
    const now = clock();
    for (const room of rooms.values()) {
      for (const seat of room.seats.slice()) {
        if (!seat.ws && now-seat.offlineSince > 60000) room.disconnect(seat,true);
      }
      if (canPrepare(room.phase) && !room.seats.some(s=>s.ws)) rooms.delete(room.code);
      else room.advance(now);
    }
  }, 1000/120);
  wss.on('close',() => clearInterval(timer));
  return wss;
}
