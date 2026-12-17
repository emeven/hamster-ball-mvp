// Shared authority & prediction. Time in game ms; coordinates in U. A snapshot
// plus future edge inputs suffices for replay, without wall clocks or callbacks.
import { newRewards, rewardBoundary, sampleFace, settle, protectedContact, multiplier, bursting } from './rewards.mjs';
import { distanceAt, speedAt, getRows, getFinish, getLayout } from '../levels/index.mjs';

const D = 1.25, VX = D / 150, HALF = .375;
const NORMAL = .85, LOW = .34, BAR = .50, HURDLE = .55;
const EPS = 1e-8, SPACE = 1e-10, NONE = -10000;
const HURDLE_DESCENT = 375 * (1 + Math.sqrt(1 - HURDLE));
const BAR_RISE = 100 * (BAR - LOW) / (NORMAL - LOW);

export function createState(mode = 'full', gap = 2.70) {
  return {
    mode, t: 0, s: 0, speed: speedAt(0), x: 0, vx: 0, lastLane: 0, target: 0,
    pose: 'run', height: NORMAL, y: 0, jumpAt: NONE, dropAt: NONE,
    landAt: NONE, bufferAt: NONE, crouchAt: NONE, extended: false,
    gap, maxGap: gap, hp: 5, hits: 0, hitAt: NONE, invulnerableUntil: 0,
    cursor: 0, contacts: [], eventId: 0, status: 'running', reason: '',
  };
}

// Keep createState as the bare GD-003 simulator for white-box tracks.
export function createRun(mode='full',gap) {
  const p=createState(mode,gap);
  if(mode==='full') p.rewards=newRewards(getLayout(mode,gap).seed);
  return p;
}

function emit(p, events, type, extra) {
  events.push({ type, id: ++p.eventId, at: p.t, ...extra });
}

function steer(p, sign) {
  const current = Math.sign(p.vx);
  if (current && sign !== current) {
    // A second reversal during the return heads back across the same interval.
    p.target = Math.abs(p.x - p.lastLane * D) < SPACE ? p.lastLane :
      (sign < 0 ? Math.floor(p.x / D) : Math.ceil(p.x / D));
  } else {
    p.target = Math.max(-1, Math.min(1, p.target + sign));
  }
  if (p.rewards && p.target!==p.x/D) p.rewards.moved=true;
  p.vx = Math.sign(p.target * D - p.x) * VX * 1000;
}

function land(p, events, up, down) {
  const wasDrop = p.pose === 'drop';
  p.pose = 'run';
  p.y = 0;
  emit(p, events, 'land', { fast: wasDrop });
  if (up || p.t - p.bufferAt <= 120 + EPS) jump(p, events);
  else if (wasDrop || down) crouch(p, events);
}

function jump(p, events) {
  p.pose = 'jump';
  p.jumpAt = p.t;
  p.landAt = p.t + 750;
  p.height = NORMAL;
  p.bufferAt = NONE;
  p.extended = false;
  emit(p, events, 'jump');
}

function crouch(p, events) {
  p.pose = 'crouch';
  p.crouchAt = p.t;
  p.height = LOW;
  p.extended = false;
  emit(p, events, 'crouch');
}

// Evaluate all simultaneous edges before contact. In particular 680 ms is
// inclusive even if the preceding call just started recovery at this instant.
function actions(p, events, up, down) {
  if (p.t - p.bufferAt > 120 + EPS) p.bufferAt = NONE;
  if (p.pose === 'jump' || p.pose === 'drop') {
    if (p.t >= p.landAt - EPS) return land(p, events, up, down);
    if (up) { p.bufferAt = p.t; emit(p, events, 'buffer'); }
    else if (down && p.pose === 'jump') {
      p.pose = 'drop';
      p.dropAt = p.t;
      p.landAt = p.t + p.y * 150;
      p.bufferAt = NONE;
      emit(p, events, 'drop');
      if (p.t >= p.landAt - EPS) land(p, events, false, false);
    }
    return;
  }
  if (up) return jump(p, events);
  if (p.pose !== 'run') {
    const age = p.t - p.crouchAt;
    if (down && !p.extended && age >= 560 - EPS && age <= 680 + EPS) {
      p.extended = true;
      emit(p, events, 'extend');
    }
    const recovery = age - (p.extended ? 1280 : 680);
    if (recovery < 100 - EPS) {
      p.pose = recovery < -EPS ? 'crouch' : 'recover';
      p.height = LOW + (NORMAL - LOW) * Math.max(0, recovery / 100);
      return;
    }
    p.height = NORMAL;
    p.pose = 'run';
    p.extended = false;
  }
  if (down) crouch(p, events);
}

function lossAt(p, time) {
  const r = (time - p.hitAt) / 600;
  return r >= 1 ? 0 : .30 * speedAt(time) * (1 - r) ** 2 * (1 + 2 * r);
}

// The product of three cubic curves has degree nine. Integrate within
// one phase only, for both the distance and the relative cart velocity.
function boosted(p,end,velocity) {
  const mid=(p.t+end)/2, half=(end-p.t)/2;
  const at=t=>velocity(t)*multiplier(p.rewards,t);
  const pair=x=>at(mid-half*x)+at(mid+half*x);
  return half/1000*(.5688888888888889*at(mid)+.4786286704993665*pair(.5384693101056831)
    +.2369268850561891*pair(.906179845938664));
}

function travel(p,end) {
  return bursting(p.rewards,p.t) ? boosted(p,end,speedAt) : distanceAt(end)-distanceAt(p.t);
}

// On each speed phase the lost speed is at most degree six. Four-point
// Gauss-Legendre integrates it exactly, including hits spanning many ticks.
function lostDistance(p, end) {
  if (p.t >= p.hitAt + 600) return 0;
  if (bursting(p.rewards,p.t)) return boosted(p,end,t=>lossAt(p,t));
  const mid = (p.t + end) / 2, half = (end - p.t) / 2;
  const pair = x => lossAt(p, mid - half * x) + lossAt(p, mid + half * x);
  return half / 1000 * (.34785484513745385 * pair(.8611363115940526)
    + .6521451548625461 * pair(.3399810435848563));
}

function crossing(lo, hi, reached) {
  while (hi - lo > 1e-10) {
    const mid = (lo + hi) / 2;
    if (reached(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

function nextBoundary(p, until, rows, finish) {
  let end = until;
  const split = at => { if (at > p.t + EPS && at < end) end = at; };
  for (const at of [15000, 45000, 80000, 100000, p.hitAt + 600, p.hitAt + 8000]) split(at);
  if (p.pose === 'jump' || p.pose === 'drop') {
    split(p.landAt);
    // Falling through the low obstacle top is the only new vertical contact
    // during continuous flight. Approaching from the side is handled below.
    split(p.pose === 'jump' ? p.jumpAt + HURDLE_DESCENT : p.landAt - HURDLE * 150);
  } else if (p.pose !== 'run') {
    const release = p.crouchAt + (p.extended ? 1280 : 680);
    split(release);
    split(release + BAR_RISE);
    split(release + 100);
  }
  if (p.vx) {
    for (let lane = -1; lane <= 1; lane++) {
      const center = lane * D;
      split(p.t + (center - p.x) * 1000 / p.vx);
      const entry = center - Math.sign(p.vx) * (D / 2 + HALF);
      split(p.t + (entry - p.x) * 1000 / p.vx);
    }
  }
  // Solve earliest front contact, finish and chase independently of tick size.
  let boundary = finish;
  for (let i = p.cursor; i < rows.length; i++) {
    const front = rows[i].start - HALF;
    if (front > p.s + SPACE) {
      boundary = Math.min(boundary, front);
      break;
    }
  }
  if(p.rewards) boundary=rewardBoundary(p,rows,split,boundary);
  const dist = boundary - p.s;
  const reached = at => travel(p,at) - lostDistance(p, at) >= dist;
  if (reached(end)) end = crossing(p.t, end, reached);
  if (lostDistance(p, end) >= p.gap)
    end = crossing(p.t, end, at => lostDistance(p, at) >= p.gap);
  return end;
}

function advance(p, end) {
  const base = travel(p,end);
  const lost = lostDistance(p, end);
  p.s += base - lost;
  const recovery = p.t >= p.hitAt + 8000 - EPS ? .03 * base : 0;
  p.gap = Math.max(0, Math.min(p.maxGap, p.gap + recovery - lost));
  if (p.vx) {
    p.x += (end - p.t) * p.vx / 1000;
    const lane = Math.round(p.x / D) || 0;
    if (Math.abs(lane * D - p.x) < SPACE) {
      p.x = lane * D;
      p.lastLane = lane;
      if (lane === p.target) p.vx = 0;
    }
  }
  p.t = end;
  p.speed = multiplier(p.rewards,end)*(speedAt(end)-lossAt(p,end));
  if (p.pose === 'jump') {
    const u = (end - p.jumpAt) / 750;
    p.y = 4 * u * (1 - u);
  } else if (p.pose === 'drop') p.y = (p.landAt - end) / 150;
}

function contacts(p, rows, events) {
  while (p.cursor < rows.length && rows[p.cursor].end < p.s - HALF - SPACE) p.cursor++;
  const touches=[];
  for (let i = Math.max(p.cursor,p.rewards?.cleared??0); i < rows.length && rows[i].start <= p.s + HALF + SPACE; i++) {
    const row=rows[i];
    for (let j=0;j<3;j++) {
      const kind=row.lanes[j];
      if (!kind) continue;
      const side=Math.abs(p.x-(j-1)*D)-(D/2+HALF);
      const vertical=kind==='low' ? p.y-HURDLE : kind==='bar' ? BAR-p.y-p.height : -1;
      if(p.rewards) sampleFace(p,row,j,side<=SPACE?0:side,vertical<=SPACE?0:vertical);
      if(side>SPACE || vertical>SPACE) continue;
      const obstacle=row.id+':'+j;
      if(!p.contacts.includes(obstacle)) touches.push({obstacle,kind,group:row.group});
    }
  }
  if(p.rewards) settle(p,rows,events,touches);
  for(const contact of touches) {
    p.contacts.push(contact.obstacle);
    if(p.rewards && protectedContact(p,events,contact)) continue;
    if(p.t < p.invulnerableUntil-EPS) continue;
    p.hp--;
    p.hits++;
    p.hitAt=p.t;
    p.invulnerableUntil=p.t+1000;
    p.speed=.70*speedAt(p.t);
    emit(p,events,'hit',{...contact,hp:p.hp});
  }
}

// Caller authenticates and deduplicates edge inputs. The optional test track
// permits isolated collision, deadline and replay fixtures without live rooms.
export function step(p, dtMs, inputs = [], track, observe) {
  const events = [];
  if (p.status !== 'running') return events;
  const end = p.t + dtMs;
  const rows = track?.rows ?? getRows(p.mode);
  const finish = track?.finish ?? getFinish(p.mode);
  const edges = inputs.filter(e => e.at >= p.t - EPS && e.at <= end + EPS)
    .sort((a, b) => a.at - b.at || a.seq - b.seq);
  let next = 0;
  while (true) {
    let up = false, down = false;
    while (next < edges.length && edges[next].at <= p.t + EPS) {
      const {role, action, at, seq} = edges[next++];
      if (role === 'A' && (action === 'left' || action === 'right')) {
        // Ordered dual taps are distinct. Opposite edges without an ordering
        // key at the same instant cancel, even on an outer lane.
        if (seq == null && edges.some(e => e.role === 'A' && e.at === at &&
            e.seq == null && e.action === (action === 'left' ? 'right' : 'left'))) continue;
        const previous = p.target;
        steer(p, action === 'left' ? -1 : 1);
        if (previous !== p.target) emit(p, events, 'steer', { target: p.target });
      } else if (role === 'B') {
        up ||= action === 'up';
        down ||= action === 'down';
      }
    }
    const priorBuffer = p.bufferAt;
    actions(p, events, up, down);
    if (observe) {
      try { observe({...p, contacts:p.contacts.slice()}, priorBuffer); } catch {}
    }
    // DEC-024 applies only after resolving sub-tick event times.
    if (p.s >= finish - SPACE) {
      p.s = finish;
      p.reason = 'finish';
      p.status = 'won';
    } else {
      contacts(p, rows, events);
      if (p.gap <= SPACE || p.hp <= 0) {
        if (p.gap <= SPACE) p.gap = 0;
        p.reason = p.gap === 0 ? 'caught' : 'broken';
        p.status = 'lost';
      }
    }
    if (p.status !== 'running') {
      emit(p, events, p.status, { reason: p.reason });
      break;
    }
    if (p.t >= end - EPS) break;
    advance(p, nextBoundary(p, Math.min(end, edges[next]?.at ?? end), rows, finish));
  }
  return events;
}
