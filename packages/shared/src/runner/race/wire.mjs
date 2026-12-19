// Fixed wire order keeps snapshots small. Presentation receives only visible
// ledgers and movement state, never server input queues or seat credentials.
const fields='s speed x vx lastLane target pose height y jumpAt dropAt landAt bufferAt crouchAt extended gap hp hitAt invulnerableUntil cleanUntil slowUntil chiliUntil catchRate ack reason'.split(' ');
const ledger='score combo seeds energy bursts burstAt item expires collected'.split(' ');
const pack=(x,keys)=>keys.map(k=>typeof x[k]==='number'?Math.round(x[k]*10000)/10000:x[k]);
const unpack=(arr,keys)=>Object.fromEntries(keys.map((k,i)=>[k,arr[i]]));
export function snapshot(w) {
  return {t:w.t,cart:w.cart,players:w.players.map(p=>[pack(p,fields),pack(p.loot,ledger)]),
    claims:w.claims,broken:w.broken,domino:w.domino,attacks:w.attacks,result:w.result};
}
export function expand(data) {
  return {...data,players:data.players.map(([motion,loot],i)=>({
    ...unpack(motion,fields),i,t:data.t,mode:'full',maxGap:8,status:'running',
    contacts:[],cursor:0,eventId:0,loot:unpack(loot,ledger)
  }))};
}
export const PATH='/race/ws';
export const protocol='race-1';
