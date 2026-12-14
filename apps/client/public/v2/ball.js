// Two independently animated residents in one clear capsule. All dimensions in ball radii.
globalThis.makeBall = function makeBall(T) {
  const group = new T.Group();
  const dollMat = new T.MeshStandardMaterial({
    vertexColors: true, roughness: 0.76, metalness: 0
  });
  const faceMat = new T.MeshBasicMaterial({ vertexColors: true });
  const orb = new T.SphereGeometry(1,16,12);
  const bead = new T.SphereGeometry(1,10,7);
  const V = T.Vector3;
  const white = 0xfffcf2, ink = 0x392332, paws = 0xffb397;

  // Bake small features into coloured meshes, split only where animation needs it.
  function batch(parent, paint, mat = dollMat) {
    const pos=[], normals=[], rgb=[], index=[];
    const matrix = new T.Matrix4(), normal = new T.Matrix3();
    const p = new V(), n = new V(), color = new T.Color();
    const q = new T.Quaternion();
    function ellipsoid(c,x,y,z,w,h,d,rotZ=0,rotX=0,rotY=0) {
      const geo = Math.max(w,h,d) < .115 ? bead : orb;
      const base=pos.length/3;
      q.setFromEuler(new T.Euler(rotX,rotY,rotZ));
      matrix.compose(p.set(x,y,z),q,n.set(w,h,d));
      normal.getNormalMatrix(matrix);
      color.setHex(c);
      for(let i=0;i<geo.attributes.position.count;i++){
        p.fromBufferAttribute(geo.attributes.position,i).applyMatrix4(matrix);
        n.fromBufferAttribute(geo.attributes.normal,i).applyNormalMatrix(normal);
        pos.push(p.x,p.y,p.z);
        normals.push(n.x,n.y,n.z);
        rgb.push(color.r,color.g,color.b);
      }
      for (const id of geo.index.array) index.push(base+id);
    }
    paint(ellipsoid);
    const geometry = new T.BufferGeometry();
    for(const [name,data] of [['position',pos],['normal',normals],['color',rgb]])
      geometry.setAttribute(name,new T.Float32BufferAttribute(data,3));
    geometry.setIndex(index);
    const mesh = new T.Mesh(geometry,mat);
    parent.add(mesh);
    return mesh;
  }
  function mouse(i) {
    const base = new T.Group(), body = new T.Group();
    group.add(base); base.add(body);
    const coat=i?0xfff7ea:0xffa043, trim=i?0xcdb7b9:0xce602c;
    const scarf=i?0x148dff:0xed3342, bib=i?0x66dcff:0xff674e;
    batch(body,e=>{
      e(coat,0,-.115,-.012,.187,.163,.157);
      e(white,0,-.129,.078,.144,.131,.102);
      // Tied collar and two short tails.
      e(scarf,0,-.064,.006,.219,.074,.203);
      e(bib,0,-.075,.040,.207,.047,.187);
      let sign=i?1:-1;
      e(scarf,.17*sign,-.087,.106,.062,.062,.065);
      e(scarf,.216*sign,-.119,.058,.048,.117,.031,.95*sign);
      e(bib,.206*sign,-.161,.069,.037,.093,.035,.38*sign);
      for(const side of [-1,1]) {
        e(coat,.165*side,-.132,.081,.063,.095,.064,.42*side,-.44);
        e(paws,.194*side,-.179,.129,.041,.047,.045);
      }
    });
    const head = new T.Group();
    head.position.set(0,.081,.013);
    body.add(head);
    batch(head,e=>{
      for (const k of [-1,1]){
        const r=i?.103:.079;
        e(trim,.174*k,.136,-.012,r,r*1.04,.051,0,-.12,.36*k);
        e(coat,.174*k,.137,.003,r*.98,r,.052,0,-.12,.36*k);
        e(0xff938e,.173*k,.137,.026,r*.72,r*.74,.042,0,-.12,.36*k);
      }
      e(coat,0,.002,0,.258,.207,.217);
      // White blaze, chubby muzzle and pink cheeks.
      if(!i) e(white,0,.033,.152,.082,.127,.071,-.08,-.57);
      e(white,0,-.068,.038,.247,.133,.193);
      for(const k of [-1,1]){
        e(white,.131*k,-.064,.077,.133,.111,.125);
        e(0xff8988,.169*k,-.049,.197,.048,.026,.012,0,.13,.45*k);
        e(white,.039*k,-.05,.208,.068,.051,.035);
      }
      if (i) {
        e(0xceb7aa,-.041,.184,.06,.022,.067,.029,.53);
        e(0xfff8e6,-.027,.192,.065,.029,.069,.037,.61);
      }
    });
    const eyes=batch(head,e=>{
      for(const k of [-1,1]){
        e(ink,.11*k,0,.196,.035,.045,.022,0,-.15,.38*k);
        e(0xffffff,.11*k-.008,.015,.217,.011,.012,.008);
      }
    },faceMat);
    eyes.position.y=.018;
    batch(head,e=>{
      e(ink,0,-.068,.242,.007,.021,.005);
      for (const k of [-1,1]) e(ink,.016*k,-.082,.24,.021,.007,.005,k*.28);
      e(i?0xe37278:0x6e3441,0,-.032,.245,.028,.019,.015);
      e(0xffdbce,-.007,-.027,.258,.009,.005,.004);
    },faceMat);
    const feet=[-1,1].map(k=>{
      const foot=batch(base,e=>{
        e(paws,0,0,0,.065,.047,.087);
        e(0xffd1b5,0,.014,.041,.061,.035,.042);
      });
      foot.position.x=.097*k;
      return foot;
    });
    return {base,body,head,eyes,feet,phase:i*Math.PI,heading:0};
  }
  const dolls=[mouse(0),mouse(1)];
  bead.dispose(); orb.dispose();
  // A single, non-refractive shell pass. Highlights are in view space; the
  // ventilation dots and seam rotate in object space, clear of the faces.
  const shell = new T.Mesh(new T.SphereGeometry(1,56,36),
    new T.ShaderMaterial({
      transparent:true,depthWrite:false,
      vertexShader:`
        varying vec3 facing;
        varying vec3 localN;
        varying vec3 eye;
        void main(){
          vec4 p=modelViewMatrix*vec4(position,1.);
          facing=normalMatrix*normal;
          localN=normal;
          eye=-p.xyz;
          gl_Position=projectionMatrix*p;
        }`,
      fragmentShader:`
        varying vec3 facing;
        varying vec3 localN;
        varying vec3 eye;
        void main(){
          vec3 n=normalize(facing), p=normalize(localN);
          float z=abs(dot(n,normalize(eye)));
          float rim=1.-smoothstep(.04,.33,z);
          float glow=pow(1.-z,2.);
          vec2 h=n.xy;
          float a=dot(h,normalize(vec2(.72,.69)));
          float b=dot(h,normalize(vec2(-.69,.72)));
          float shine=(1.-smoothstep(.9,1.,length(vec2((b-.75+.7*a*a)/.052,a/.29))))*
             smoothstep(.00,.2,z);
          shine+=1.-smoothstep(.037,.055,length(h-vec2(-.73,.26)));
          shine+=.65*(1.-smoothstep(.05,.07,length(h-vec2(.48,-.69))));
          float seam=1.-smoothstep(.008,.023,abs(p.y));
          float vents=smoothstep(.90,.98,cos(atan(p.z,p.x)*14.))*
            (1.-smoothstep(.022,.033,abs(abs(p.y)-.095)));
          vec3 tint=vec3(.34,.86,1.);
          float alpha=.026+.35*glow+.66*rim;
          alpha+=.45*seam*glow+.35*vents*(.15+glow);
          tint=mix(tint,vec3(1.),max(shine,rim));
          gl_FragColor=vec4(tint,min(1.,alpha+.88*shine));
          #include <colorspace_fragment>
        }`
    }));
  shell.renderOrder=4;
  group.add(shell);
  const axis = new V();
  let clock=0,impact=0,lastHits=0;
  function update(s,dt) {
    dt=Math.min(dt||0,.1);
    clock+=dt;
    const speed=Math.hypot(s.vx,s.vz);
    if(speed>.001) shell.rotateOnWorldAxis(axis.set(s.vz,0,-s.vx).normalize(),dt*speed);
    const squash=Math.min(1,(s.flat||0)*4);
    group.scale.set(1+.26*squash,1-.86*squash,1+.26*squash);
    // Shift child space instead of the external follow point.
    shell.position.y=-.86*squash/group.scale.y;
    if(s.hits>lastHits) impact=1;
    lastHits=s.hits||0;
    impact*=Math.exp(-dt*5.5);
    for(const [i,m] of s.mice.entries()){
      const {base,head,body,feet,eyes}=dolls[i];
      const inferred=Math.max(speed*.14,Math.hypot(m.vx||0,m.vz||0)*.8,
        Math.max(0,Math.hypot(m.x,m.z)-.33)*4);
      const run=s.flat?0:Math.min(1,m.ix==null?inferred:Math.hypot(m.ix,m.iz));
      const targetHeading=(m.ix??s.vx*.09)*.74;
      dolls[i].heading+=(targetHeading-dolls[i].heading)*(1-Math.exp(-dt*14));
      const t=clock+i*1.7;
      dolls[i].phase+=dt*(7+run*15);
      const step=Math.sin(dolls[i].phase);
      const hop=Math.abs(step)*run;
      const lean=Math.min(1,Math.max(-1,m.x*1.35));
      base.position.set(m.x,m.y+shell.position.y,m.z);
      base.rotation.z=lean*.55+impact*Math.sin(clock*24+i)*.43;
      body.position.y=hop*.028+Math.sin(3*t)*.008+(s.won?Math.abs(Math.sin(5*t))*.12:0);
      body.rotation.z=step*run*.085;
      head.rotation.x=-.63+.20*m.z+Math.sin(4*t)*.044+impact*.33;
      head.rotation.y=-.34*m.x+dolls[i].heading+.13*Math.sin(2*t);
      head.rotation.z=-.29*lean+Math.sin(2*t)*.07;
      const blink=Math.pow(Math.max(0,Math.cos(2.18*t+1.4)),90);
      eyes.scale.y=Math.max(.09,1-blink-impact*.85);
      for(const [k,f] of feet.entries()){
        const stride=(k?1:-1)*step*run;
        f.position.y=-.247+.045*Math.max(0,stride);
        f.position.z=.078+stride*.086;
        f.rotation.x=-stride*.75;
      }
    }
  }
  return {group,update};
};
