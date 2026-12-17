import * as T from 'three';

export const clips=['Idle','Run','Jump','Crouch','FastFall','Hit'];
const unit=x=>Math.max(0,Math.min(1,x));

// Clip time follows the presented simulation. Network pauses halt both weights
// and bone motion. The renderer never changes the authoritative collision pose.
export function motion(s){
  const {t,pose,hitAt,jumpAt,dropAt,landAt,crouchAt}=s;
  if(s.countdownMs!=null) return ['Idle',(3000-s.countdownMs)/1000];
  if(pose==='drop') return ['FastFall',.32*unit((t-dropAt)/Math.max(1,landAt-dropAt))];
  if(t-hitAt<560 && hitAt>=Math.max(jumpAt,crouchAt)) return ['Hit',(t-hitAt)/1000];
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
  for(const name of clips){
    const clip=T.AnimationClip.findByName(gltf.animations,name);
    if(!clip) throw Error('Missing ART-003 clip '+name);
    const action=mixer.clipAction(clip);
    if(name!=='Run' && name!=='Idle'){
      action.setLoop(T.LoopOnce,1);
      action.clampWhenFinished=true;
    }
    action.paused=true;
    actions.set(name,action);
  }
  body.add(root);
  body.scale.setScalar(.163);
  body.rotation.y=Math.PI;
  body.position.set(i ? .226 : -.226,-.312,0);
  let active,old,changedAt=0,stamp=0;
  function sample(state){
    const [name,seconds]=motion(state);
    const now=state.countdownMs!=null?-state.countdownMs:state.t;
    const next=actions.get(name);
    if(next!==active || now<stamp || now-stamp>240){
      old?.stop();
      old=active;
      if(name==='FastFall' || now<stamp || now-stamp>240 || old===next){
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
    if(old){
      old.setEffectiveWeight(1-fade);
      if(fade===1){old.stop();old=null;}
    }
    const duration=active.getClip().duration;
    active.time=name==='Run'?(seconds+i*duration/4)%duration:
      name==='Idle'?seconds%duration:Math.min(seconds,duration);
    active.setEffectiveWeight(fade);
    mixer.update(0);
    return name;
  }
  return {body,sample,dispose(){
    mixer.stopAllAction();
    mixer.uncacheRoot(root);
    root.traverse(o=>{
      if(!o.isSkinnedMesh)return;
      o.skeleton.dispose();
      o.material.map?.dispose();
    });
  }};
}
