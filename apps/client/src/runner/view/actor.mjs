import * as T from 'three';

export const clips=['Idle','Run','Jump','Crouch','FastFall','Hit'];
export const reactions=['Panic','Excited','Impact','LookBack','Celebrate'];
const unit=x=>Math.max(0,Math.min(1,x));

// Clip time follows the presented simulation. Network pauses halt both weights
// and bone motion. The renderer never changes the authoritative collision pose.
export function motion(s,enhanced=false){
  const {t,pose,hitAt,jumpAt,dropAt,landAt,crouchAt}=s;
  if(s.countdownMs!=null) return ['Idle',(3000-s.countdownMs)/1000];
  if(pose==='drop') return ['FastFall',.32*unit((t-dropAt)/Math.max(1,landAt-dropAt))];
  if(!enhanced && t-hitAt<560 && hitAt>=Math.max(jumpAt,crouchAt)) return ['Hit',(t-hitAt)/1000];
  if(pose==='jump') return ['Jump',.72*unit((t-jumpAt)/750)];
  if(pose==='crouch'||pose==='recover'){
    const age=t-crouchAt;
    const end=s.extended?1280:680;
    return ['Crouch',Math.min(age,680)/1000 + Math.max(0,age-end)/1000];
  }
  const r=s.rewards;
  // Keep the stride phase continuous at both edges of every burst.
  const bonus=r?.bursts ? .12*((r.bursts-1)*5000+Math.min(5000,Math.max(0,t-r.burstAt))) : 0;
  return ['Run',(t+bonus)/1000];
}

export function actor(gltf,i){
  const body=new T.Group(), root=gltf.scene;
  const mixer=new T.AnimationMixer(root);
  const actions=new Map();
  const find=name=>T.AnimationClip.findByName(gltf.animations,name);
  const enhanced=reactions.every(find);
  function action(clip,loop=false) {
    const a=mixer.clipAction(clip);
    if(!loop) {
      a.setLoop(T.LoopOnce,1);
      a.clampWhenFinished=true;
    }
    a.paused=true;
    return a;
  }
  for(const name of clips) {
    const clip=find(name);
    if(!clip) throw Error('Missing ART-003 clip '+name);
    actions.set(name,action(clip,name==='Run'||name==='Idle'));
  }
  // In play the head, ears, expression and arms react while the original
  // run clip drives feet, torso and root. No overlapping track writers.
  if(enhanced) {
    const upper=t=>/_Head\.|_Ear[LR]\.|_Arm[LR]\.|\.morphTargetInfluences$/.test(t.name);
    const select=(name,predicate)=>{
      const c=find(name);
      return new T.AnimationClip(name+'-partial',c.duration,c.tracks.filter(predicate));
    };
    actions.set('Stride',action(select('Run',t=>!upper(t)),true));
    for(const name of reactions) actions.set(name,action(name==='Impact'?find(name):select(name,upper)));
    actions.set('Victory',action(find('Celebrate')));
  }
  body.add(root);
  body.scale.setScalar(.163);
  body.rotation.y=Math.PI;
  body.position.set(i ? .226 : -.226,-.312,0);
  let active,old,changedAt=0,stamp=0,blocked;
  function sample(state,fx) {
    let [name,seconds]=motion(state,enhanced);
    const runTime=seconds;
    const now=state.countdownMs!=null?-state.countdownMs:state.t;
    const cue=fx?.reaction;
    if(enhanced && fx?.victory!=null) {
      name='Victory';
      seconds=fx.victory/1000;
    } else if(enhanced && cue) {
      // Local predicted jump/drop/crouch also interrupts the gesture. Do
      // not pick up the remainder of an interrupted cue on landing.
      if(name!=='Run') blocked=cue;
      else if(cue!==blocked && fx.t>=cue.at && fx.t<cue.until) {
        name=cue.name;
        seconds=(fx.t-cue.at)/1000;
      }
    }
    const next=actions.get(name);
    const partial=enhanced && reactions.includes(name) && name!=='Impact';
    const stride=actions.get('Stride');
    if(next!==active || now<stamp || now-stamp>240) {
      old?.stop();
      old=active;
      if(name==='FastFall' || name==='Victory' || now<stamp || now-stamp>240 || old===next) {
        old?.stop();
        old=null;
      }
      changedAt=now;
      active=next;
      active.play();
      active.paused=true;
    }
    stamp=now;
    const fade=old?unit((now-changedAt)/70):1;
    if(old) {
      old.setEffectiveWeight(1-fade);
      if(fade===1){old.stop();old=null;}
    }
    if(stride) {
      if(partial) {
        stride.play();
        stride.paused=true;
        const duration=stride.getClip().duration;
        stride.time=(runTime+i*duration/4)%duration;
        stride.setEffectiveWeight(fade);
      } else if(stride.isScheduled()) stride.stop();
    }
    const duration=active.getClip().duration;
    active.time=name==='Run'?(seconds+i*duration/4)%duration:
      name==='Idle'?seconds%duration:Math.min(seconds,duration);
    active.setEffectiveWeight(fade);
    mixer.update(0);
    return name;
  }
  return {body,sample,enhanced,dispose(){
    mixer.stopAllAction();
    mixer.uncacheRoot(root);
    root.traverse(o=>{
      if(!o.isSkinnedMesh)return;
      o.skeleton.dispose();
      o.material.map?.dispose();
    });
  }};
}
