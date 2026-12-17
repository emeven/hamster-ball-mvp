// Synthetic wheel rumble, axle clicks and confirmed impacts. No external assets.
let ctx, gain, next = 0, muted = false;
export function unlock() {
  if (!window.AudioContext) return;
  if (!ctx) {
    ctx = new AudioContext();
    gain = ctx.createGain();
    gain.connect(ctx.destination);
  }
  ctx.resume().catch(()=>{});
}
export function toggle() {
  unlock();
  muted = !muted;
  if (gain) gain.gain.value = muted ? 0 : 1;
  return !muted;
}
function note(a,b,volume,length,type='sine',delay=0) {
  if (!ctx || muted || ctx.state !== 'running') return;
  const t = ctx.currentTime + delay;
  const osc = ctx.createOscillator(), env = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(a,t);
  osc.frequency.exponentialRampToValueAtTime(b,t+length);
  env.gain.setValueAtTime(0,t);
  env.gain.linearRampToValueAtTime(volume,t+.006);
  env.gain.exponentialRampToValueAtTime(.0001,t+length);
  osc.connect(env).connect(gain);
  osc.start(t); osc.stop(t+length+.01);
}
export function wheels(s) {
  if (!ctx || ctx.currentTime < next || s.mode==='drill') return;
  const pressure = 1-s.gap/s.maxGap;
  next = ctx.currentTime + (1.55-.6*pressure)/s.speed;
  note(143,52,.03+.12*pressure,.16,'triangle');
  note(600,220,.007+.04*pressure,.045,'triangle',.03);
}
export function sound({type}) {
  if(type==='seed') note(880,1260,.044,.09);
  if(type==='item' || type==='near' || type==='team') note(660,1320,.11,.19);
  if(type==='shield' || type==='break') note(380,82,.12,.14,'triangle');
  if(type==='burst') [523,784,1047].forEach((a,i)=>note(a,a*1.2,.16,.23,'triangle',i*.07));
  if(type==='warning') [0,.18,.36].forEach(d=>note(988,760,.085,.105,'sine',d));
  if (type==='hit') note(269,45,.28,.3,'triangle');
  if (type==='jump') note(375,820,.1,.16);
  if (type==='won') [523,659,784,1047].forEach((v,i)=>note(v,v,.14,.4,'sine',i*.11));
  if (type==='lost') note(392,82,.15,.7,'triangle');
}
