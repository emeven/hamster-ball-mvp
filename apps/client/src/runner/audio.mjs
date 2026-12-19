// One context per page. Only decoded data survives a round.
const tracks=['sneak-bass','sneak-strings','sneak-clarinet'];
const normal=[1,1,1], collecting=[.73,.59,.31], critical=[.45,.32,.17];
const buffers=new Map(), loops=new Map(), voices=new Set();
let ctx, master, muted=false, tickAt=null, nextMix=0;
const url=new URL('./assets/ui-004/',import.meta.url);
async function load() {
  const manifest=await (await fetch(new URL('manifest.json',url))).json();
  const keys=Object.keys(manifest.assets).filter(key=>manifest.assets[key].sampleRate);
  // Prioritise the stems. Do not let decoding or missing audio block play.
  keys.sort((a,b)=>Number(tracks.includes(b))-Number(tracks.includes(a)));
  async function worker() {
    while(keys.length) {
      const key=keys.shift(), {path,loop}=manifest.assets[key];
      try {
        const res=await fetch(new URL(path,url));
        if(!res.ok) continue;
        const buffer=await ctx.decodeAudioData(await res.arrayBuffer());
        buffers.set(key,{buffer,loop});
      } catch { /* A single unsupported FLAC falls back independently. */ }
    }
  }
  await Promise.all(Array.from({length:4},worker));
}
export function unlock() {
  const Context=window.AudioContext || window.webkitAudioContext;
  if(!Context || ctx?.state==='running') return;
  try {
    if(!ctx) {
      ctx=new Context();
      master=ctx.createGain();
      master.gain.value=muted?0:.66;
      master.connect(ctx.destination);
      load().catch(()=>{});
      ctx.addEventListener('statechange',()=>{if(ctx.state!=='running') silence();});
    }
    // Both operations must be synchronous with an actual touch/key gesture.
    ctx.resume().catch(()=>{});
    const pulse=ctx.createBufferSource();
    pulse.buffer=ctx.createBuffer(1,1,ctx.sampleRate);
    pulse.connect(master);
    pulse.start();
  } catch { /* A later user gesture can retry the unlock. */ }
}
export function toggle() {
  unlock();
  muted=!muted;
  if(master) master.gain.value=muted?0:.66;
  if(muted) silence();
  return !muted;
}
function voice(source) {
  const gain=ctx.createGain();
  source.connect(gain).connect(master);
  const v={source,gain};
  voices.add(v);
  source.onended=()=>{
    source.disconnect();
    gain.disconnect();
    voices.delete(v);
  };
  return v;
}
function stop(v,fade=0) {
  const now=ctx.currentTime;
  if(fade) v.gain.gain.setTargetAtTime(0,now,fade/4);
  else v.gain.gain.value=0;
  v.source.stop(now+fade);
  if(!fade) voices.delete(v);
}
export function silence() {
  for(const v of voices) stop(v);
  loops.clear();
  tickAt=null;
  nextMix=0;
}
function play(key,level,when=ctx.currentTime,offset=0) {
  const data=buffers.get(key);
  if(!data) return false;
  const source=ctx.createBufferSource();
  source.buffer=data.buffer;
  source.loop=data.loop;
  const v=voice(source);
  v.level=v.gain.gain.value=level;
  if(data.loop) loops.set(key,v);
  source.start(when,offset%data.buffer.duration);
  return true;
}
function volume(key,value) {
  const v=loops.get(key);
  if(!v || v.level===value) return;
  v.level=value;
  v.gain.gain.setTargetAtTime(value,ctx.currentTime,value===0 ? .08 : .042);
}
function loop(key,on,level,offset) {
  if(!on) {
    if(loops.has(key)) stop(loops.get(key),.16);
    loops.delete(key);
    return;
  }
  if(!loops.has(key)) play(key,0,ctx.currentTime,offset);
  volume(key,level);
}
function note(a,b,level,length,type='sine',delay=0) {
  const t=ctx.currentTime+delay;
  const osc=ctx.createOscillator(), env=voice(osc).gain;
  osc.type=type;
  osc.frequency.setValueAtTime(a,t);
  osc.frequency.exponentialRampToValueAtTime(b,t+length);
  env.gain.setValueAtTime(0,t);
  env.gain.linearRampToValueAtTime(level,t+.006);
  env.gain.exponentialRampToValueAtTime(.0001,t+length);
  osc.start(t);
  osc.stop(t+length+.01);
}
function cue(key,warn) {
  if(key==='approach') return note(195,480,.105,.24,'triangle');
  if(key==='danger') return [0,.15].forEach(d=>note(880,530,.15,.12,'triangle',d));
  const seed=key.startsWith('seed-'), combo=key.startsWith('combo-');
  const level=seed?(warn ? .23 : .63):combo?(warn ? .48 : .82):key==='burst-warn'?1.45:1;
  if(play(key,level)) return;
  if(seed || combo) note(880,1260,.06*level,.09);
  if(key==='item') note(660,1320,.11,.19);
  if(key==='block'||key==='smash') note(380,82,.12,.14,'triangle');
  if(key==='burst-on') [523,784,1047].forEach((a,i)=>note(a,a*1.2,.16,.23,'triangle',i*.07));
  if(key==='burst-warn') [0,.24].forEach(d=>note(988,760,.1,.105,'sine',d));
  if(key==='burst-off') note(740,390,.08,.23);
  if(key==='hit') note(269,45,.28,.3,'triangle');
  if(key==='jump') note(375,820,.1,.16);
}
export function finish(result,sounds) {
  if(muted || ctx?.state!=='running' || document.hidden) return;
  if(sounds.includes('hit')) cue('hit',false);
  if(result==='won') [523,659,784,1047].forEach((v,i)=>note(v,v,.14,.4,'sine',i*.11));
  else note(392,82,.15,.7,'triangle');
}
export function mix({t,rewards},{ratio,dense,age,burst,sounds}) {
  if(muted || ctx?.state!=='running' || document.hidden) return;
  const warn=burst && age>=4000;
  for(const key of sounds) cue(key,warn);
  if(rewards && !loops.has(tracks[0]) && tracks.every(key=>buffers.has(key))) {
    // A shared start on the audio clock, including mid-round decode and
    // recovery. Use native whole-buffer loops, never timers for the seams.
    const when=ctx.currentTime+.035;
    for(const key of tracks) play(key,0,when,t/1000);
    nextMix=0;
  }
  if(t<nextMix && !sounds.length) return;
  nextMix=t+40;
  const levels=ratio<=.2?critical:dense?collecting:normal;
  const duck=warn ? .708 : burst && age<420 ? .562 : 1;
  tracks.forEach((key,i)=>volume(key,levels[i]*duck));
  loop('burst-wind',burst,.9,age/1000);
  const pressure=Math.max(0,1-2*ratio);
  loop('cart-roll',ratio<=.5,.36+pressure*.84,t/1000);
  if(ratio>.5) tickAt=null;
  else if(tickAt==null || t>=tickAt) {
    if(!play('cart-tick',.45+pressure*.55)) note(143,52,.12,.16,'triangle');
    tickAt=t+800-pressure*220;
  }
}
