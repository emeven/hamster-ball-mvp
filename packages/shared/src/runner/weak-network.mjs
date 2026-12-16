// QA-003 F1 trial values. All durations here are monotonic wall milliseconds.
export const tuning = Object.freeze({
  regular: 750, fast: 250, burst: 3000, inFlight: 4, timeout: 2000,
  pair: 2000, triple: 5000, recent: 8, tier: 50, cap: 400,
  margin: 50, reserve: 100, uplinkMargin: 25,
  stable: 3000, samples: 6, fresh: 1000, deviation: 30, uplinks: 3,
  distribute: 1000, countdown: 3000
});

// Consistency check, not a credential. Hash exactly what the peer reconstructs.
export function baselineId({round,generation,tick,state,ack,last,executedAt,eventId},layout) {
  const data = JSON.stringify([round,generation,tick,state,ack,last,executedAt,eventId,layout]);
  let hash = 2166136261;
  for (let i=0; i<data.length; i++) hash = Math.imul(hash ^ data.charCodeAt(i),16777619);
  return (hash >>> 0).toString(16);
}
