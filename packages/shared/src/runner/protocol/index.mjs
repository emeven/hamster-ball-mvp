// Versioned wire contract. All absolute input times are relative to the round
// start on the server's monotonic clock, in ms. Snapshot units are U and U/s.
export const PATH = '/v3/ws';
export const DT = 1000 / 60;
export const controls = { A: ['left', 'right'], B: ['up', 'down'] };
export const routes = {full:'失控购物车', sample:'分路与合流', drill:'折返练习'};
export const validCode = code => /^\d{6}$/.test(code);
export const makeCode = () => String(100000 + crypto.getRandomValues(new Uint32Array(1))[0] % 900000);

// Opt-in on the ordered primary socket only. Never share references across
// recipients, connections, rounds, phase transitions or recovery generations.
const scope = m => [m.round,m.generation,m.phase,m.planVersion,m.budgetVersion].join('/');
export function snapshotEncoder() {
  let previous, context, key=0, lastFull=-Infinity;
  return m=>{
    if(m.type!=='snap' || !m.state.rewards || (m.phase!=='running' && m.phase!=='paused')) return m;
    const id=scope(m), frozen=m.phase==='paused';
    // The authority mutates its state in place. Compare the wire value,
    // not object identity. Always transmit new rewards on the current tick.
    const value=JSON.stringify(frozen?m.state:m.state.rewards);
    if(id!==context || value!==previous || m.now-lastFull>=1000) {
      previous=value;
      context=id;
      lastFull=m.now;
      return {...m,fullKey:++key};
    }
    const state=frozen?undefined:{...m.state,rewards:undefined};
    return {...m,state,cues:undefined,repeatKey:key};
  };
}

export function snapshotDecoder() {
  let previous, context, key;
  return m=>{
    if(m.type!=='snap') return m;
    if(m.fullKey!=null) {
      context=scope(m);
      previous=m.phase==='paused'?m.state:m.state.rewards;
      key=m.fullKey;
    }
    if(m.repeatKey==null) return m;
    if(context!==scope(m) || m.repeatKey!==key || !previous) return null;
    // Reconstruct before baseline verification. Prediction clones the result.
    return {...m,state:m.phase==='paused'?previous:{...m.state,rewards:previous}};
  };
}
