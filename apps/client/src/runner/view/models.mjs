import * as T from 'three';

const cream = 0xfff0ca, mint = 0x19b9ab, orange = 0xff8347, ink = 0x3b4456, rose = 0xff9297;
const cube = new T.BoxGeometry(), globe = new T.SphereGeometry(1,16,12);
const button = new T.CylinderGeometry(1,1,1,14).rotateX(Math.PI/2);

// Bake each rigid toy part into a single draw, preserving face normals and linear colours.
function sculpt(material, build) {
  const p=[], n=[], c=[], idx=[];
  function shape(g, color, x,y,z,w,h,d, rz=0, rx=0) {
    const base=p.length/3, v=new T.Vector3(), tint=new T.Color(color);
    const q=new T.Quaternion().setFromEuler(new T.Euler(rx,0,rz));
    const scale=new T.Vector3(w,h,d);
    for(let i=0;i<g.attributes.position.count;i++){
      v.fromBufferAttribute(g.attributes.position,i).multiply(scale).applyQuaternion(q);
      p.push(v.x+x,v.y+y,v.z+z);
      v.fromBufferAttribute(g.attributes.normal,i).divide(scale).normalize().applyQuaternion(q);
      n.push(v.x,v.y,v.z);
      c.push(tint.r,tint.g,tint.b);
    }
    for(const i of g.index.array) idx.push(base+i);
  }
  build(shape.bind(null,cube),shape.bind(null,globe),shape.bind(null,button));
  const geo=new T.BufferGeometry().setIndex(idx);
  for(const [k,a] of Object.entries({position:p,normal:n,color:c})) geo.setAttribute(k,new T.Float32BufferAttribute(a,3));
  return new T.Mesh(geo,material);
}

export function shop(mat, variant) {
  const hue=[mint,0xf36c54,0x669cca,0xffbc4e][variant];
  return sculpt(mat,(box,oval,disk)=>{
    // Interior courtyard, recessed window frames and striped fabric canopy
    box(0xe6ac79,0,2,0,5.98,5,.4);
    box(0xffce91,0,5,-.6,5.98,2+variant,1);
    for(const x of [-1.35,1.35]){
      for (const y of [1.2,3.85]){
        box(cream,x,y,.25,2.55,1.93,.15);
        box(0x496678,x,y,.35,2.33,1.75,.1);
        box(0x7eb8bc,x,y+.11,.411,2.23,1.45,.03);
        box(cream,x,y,.44,.08,1.72,.12);
        box(0xc48357,x,y-.85,.44,2.45,.15,.4);
      }
      box(cream,x,.44,.7,2.38,.09,.5);
      for(let i=-1;i<=1;i++){
        const a=x+i*.58;
        box([orange,hue,cream][1+i],a,.69,.66,.5,.43,.4);
        box(0xe6ac79,a,.91,.66,.51,.07,.41);
      }
    }
    box(hue,0,2.8,.32,5.95,.52,.3);
    box(cream,0,3.08,.35,5.99,.1,.44);
    for (let i=0;i<12;i++){
      const color=i%2 ? cream : hue, x=i*.5-2.75;
      box(color,x,2.3,.8,.499,.14,.96,0,.39);
      box(color,x,2.04,1.23,.499,.22,.13);
      disk(color,x,1.95,1.23,.248,.16,.13);
    }
    // Round paw-print marquee
    disk(0xc78253,0,2.98,.54,.66,.66,.17);
    disk(cream,0,3,.66,.58,.58,.13);
    disk(hue,0,2.88,.74,.26,.18,.05);
    for(let i=-1;i<=1;i++) disk(hue,i*.245,3.25-Math.abs(i)*.1,.74,.1,.12,.05);
    box(0xc8824b,-2.8,.2,1,.65,.48,.64);
    box(cream,-2.8,.46,1,.74,.08,.72);
    oval(0x529975,-2.8,.81,1,.48,.52,.45);
    oval(0x86c565,-2.82,1.22,1,.33,.47,.34);
  });
}

export function street(mat){
  return sculpt(mat,box=>{
    for(let i=0;i<6;i++){
      const z=i-2.5;
      box(i%2?0xf6ce94:0xf5c48b,0,-.08,z,4,.16,.997);
      box(0xc2845a,0,-.09,z,4,.15,1);
      for(const side of [-1,1]) {
        box(cream,side*.625,.002,z,.047,.004,.49);
        box(i%2?0x3eb5a9:cream,side*1.99,.064,z,.22,.16,.996);
        box(0xe9a46d,side*2.51,0,z,.8,.12,.998);
        box(0xde9c65,side*1.8,.002,z,.13,.004,.998);
        box(cream,side*1.71,.004,z,.032,.006,1);
      }
    }
    // Overhead gold arcade beams
    box(0xecba76,0,5.15,0,7,.3,.36);
    box(cream,0,5.34,0,7,.1,.6);
    for (const s of [-1,1]){
      box(0xffd490,s*2.66,2.65,0,.26,5.3,.32);
      box(0xeaa25f,s*2.29,4.75,0,.24,1.53,.26,-s*.8);
      box(cream,s*2.65,.23,0,.44,.46,.44);
      box(cream,s*2.65,4.13,0,.44,.14,.44);
    }
  });
}

export function obstacle(mat,type) {
  return sculpt(mat,(box,_,disk)=>{
    if(type==='wall'){
      for(let i=0;i<3;i++) {
        const y=i*.7+.35;
        box(i%2?0xbf6540:0xd78245,0,y,0,1.235,.695,1);
        box(0x974d34,0,y,.501,1.14,.61,.02);
        for(const s of [-1,1]){
          box(0xe49450,s*.53,y,.54,.11,.67,.075);
          box(0xf3ad60,0,y+s*.29,.54,1.18,.1,.075);
          box(0xf4b565,0,y,.539,.96,.105,.046,s*.47);
        }
      }
      box(0xd7483c,0,1.05,.585,.47,.47,.025,.785);
      box(cream,0,1.13,.61,.084,.22,.026);
      box(cream,0,.934,.61,.084,.075,.026);
    } else {
      const up=type==='low', hue=up?0xfa5b30:0x067f96, y=up?.266:.8;
      if(!up){
        // Keep a backlit opening under the sign. Hanging straps suggest a blocked high lane.
        for(const s of [-1,1]) box(ink,s*.42,2.02,0,.045,2,.092);
        box(0x0f596b,0,1.46,0,1.235,.85,.25);
        for(let i=-2;i<=2;i++) box(0x399daf,i*.23,1.51,.145,.09,.48,.054,.36);
      }
      box(hue,0,y,0,1.234,up?.525:.60,1);
      for(const s of [-1,1]){
        box(cream,0,y+s*(up?.23:.266),0,1.24,.048,1.012);
        box(cream,s*.103,y,.524,.31,.086,.04,s*(up?-.72:.72));
        if(up){
          disk(0xffcd65,s*.436,y,.52,.139,.139,.04);
          for(let i=-1;i<=1;i++) disk(0x8e4828,s*.436+i*.069,y+(i===0?-.052:.05),.55,.024,.024,.04);
        } else box(cream,s*.417,y,.521,.067,.25,.04,.38);
      }
    }
  });
}

export function finishGate(mat) {
  return sculpt(mat,box=>{
    for(const side of [-1,1]) box(mint,2*side,1.5,0,.13,3,.13);
    for(let x=-8;x<8;x++) for(let y=0;y<2;y++){
      const col=(x+y)%2?ink:cream;
      box(col,x*.25+.125,2.7+y*.25,0,.25,.25,.11);
      box(col,x*.25+.125,.011,-y*.25,.25,.018,.25);
    }
  });
}

export function mouse(mat,white){
  const fur=white?0xfffbec:0xfca344,pink=0xf99287;
  const body = new T.Group();
  const torso = sculpt(mat,(_,oval)=>{
    oval(fur,0,-.116,0,white?.126:.163,.181,.144);
    oval(cream,0,-.117,-.053,.129,.156,.112);
    if(!white){
      oval(mint,0,-.023,0,.18,.061,.162);
      oval(0x078980,0,-.055,0,.165,.042,.157);
      oval(mint,-.12,-.035,.11,.052,.044,.039);
      oval(cream,0,-.191,.139,.059,.056,.051);
    }
  });
  const head=sculpt(mat,(_,oval)=>{
    oval(fur,0,0,0,white?.157:.193,.152,.153);
    for(const s of [-1,1]){
      const r=white?.085:.058;
      oval(fur,s*.122,.11,.016,r,r,.043);
      oval(pink,s*.122,.112,-.005,r*.81,r*.81,.035);
      oval(0xffb8a1,s*.126,.119,.05,r*.58,r*.58,.01);
      oval(cream,s*.054,-.066,-.108,.077,.054,.066);
      oval(ink,s*.073,.002,-.135,.018,.025,.017);
      oval(0xffffff,s*.076,.013,-.148,.006,.006,.006);
      oval(rose,s*.107,-.044,-.111,.026,.013,.011);
    }
    oval(0x814034,0,-.043,-.17,.022,.015,.018);
    if(!white) oval(0xffca72,0,.084,.035,.053,.075,.097);
  });
  head.position.y=.092;
  const tail = sculpt(mat,(_,oval)=>{
    if(!white){
      oval(mint,-.039,-.011,.041,.077,.027,.035,.24);
      oval(0x06a79d,-.016,-.051,.045,.025,.069,.026,-.26);
    } else for(let i=0;i<=15;i++){
      const t=i/15;
      oval(pink,.119*t,.057*Math.sin(t*5),.17*t,.015,.015,.015);
    }
  });
  tail.position.set(white?0:-.107,white?-.195:-.038,.124);
  body.add(torso,head,tail);
  const limbs=[-1,1].map(side=>{
    const foot=sculpt(mat,(_,oval)=>oval(pink,0,0,0,.045,.037,.068));
    const paw=sculpt(mat,(_,oval)=>oval(fur,0,0,0,.04,.069,.039));
    body.add(foot,paw);
    return {side,foot,paw};
  });
  return {body,animate(time,air,squish,vx,shock,look){
    const phase=time*22+(white?2:0), bob=Math.sin(phase);
    body.position.set((white?.182:-.19)-vx*.017,.015+bob*bob*.018+air*.026,0);
    body.scale.setScalar(white?.92:.95);
    body.rotation.z=-vx*.093+bob*.043;
    body.rotation.x=-squish*.47-.14+air*.17;
    head.rotation.z=(white?-.08:.07)+bob*.073;
    head.rotation.x=air*.18+shock*.52;
    head.rotation.y=(white?-1:1)*look*2.52;
    tail.rotation.x=bob*.28-air*.33;
    tail.rotation.y=bob*.25;
    for(const {side,foot,paw} of limbs){
      const swing=side*bob;
      foot.position.set(side*.073,-.302+.059*Math.max(0,swing)+.068*air,.106*side*Math.cos(phase)+air*.075);
      paw.position.set(side*((white?.123:.145)+air*(white?.072:.018)),-.113+air*.124,.085*swing);
      paw.rotation.x=-swing*.85;
      paw.rotation.z=-side*air*1.35;
    }
  }};
}
