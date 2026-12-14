// Canvas projection for devices without WebGL 2. Same state and collision map.
export function lite(){
 const canvas=document.createElement('canvas'),c=canvas.getContext('2d');
 const rect=(x,y,w,h,r,color)=>{c.fillStyle=color;c.beginPath();c.roundRect(x,y,w,h,r);c.fill()};
 const dot=(x,y,r,col,ry=r)=>{c.fillStyle=col;c.beginPath();c.ellipse(x,y,r,ry,0,0,7);c.fill()};
 const milk='#fff6de',ink='#553833',pink='#ff9895';
 return {domElement:canvas,info:{render:{calls:0}},setPixelRatio(){},setSize(w,h){canvas.width=w;canvas.height=h},
 render(scene,cam,s,live){
 const W=canvas.width,H=canvas.height,u=live?Math.min(W/13,H/11):Math.min(W/9,H/6);
 c.setTransform(u,0,0,u,W*.5-s.x*u*.78,H*.69-s.z*u*.8);
 rect(-100,-200,200,400,0,'#92d39d');
 for(let i=-25;i<10;i++){
   const y=i*4;
   for(const side of [-1,1]){
    const x=side*8.7;
    rect(x-2,y,4,3.85,.3,'#5c9c83');
    rect(x-2,y-.35,4,3.8,.3,milk);
    rect(x-1.5,y+.6,3,2.3,.2,'#98cece');
    const paint=['#ed7c6f','#46b9ad','#eca443'][Math.abs(i+side)%3];
    rect(x-2.1,y-.4,4.2,1.8,.27,paint);
    for(let j=0;j<8;j++)rect(x-2.08+j*.52,y+.8,.52,.9,.14,j%2?milk:paint);
    dot(side*6.55,y+.5,.75,'#448f70');dot(side*6.55,y+.25,.7,'#70bd69');dot(side*6.7,y+.04,.42,'#acda70')
   }
 }
 rect(-6,-120,12,131,0,'#ffdfa4');
 for(const side of [-1,1])for(let i=-55;i<10;i++)rect(side*5.84-.16,i*1.6,.32,1.6,0,i%2?milk:'#fa8861');
 for(let j=-32;j<4;j++)for(let k=-2;k<=2;k++)rect(k*2,j*2.5,.33,.14,.06,'#efc388');
 c.save();c.scale(1,.8);
 rect(-6,-39,12,2,0,'#3185ae');rect(-6,-37,12,5,0,'#eaa361');
 for(let i=0;i<3;i++)for(const side of [-1,1]){c.save();c.translate(0,-36+i*1.4);c.rotate(side*.45);rect(side>0?-.06:-1.5,0,1.56,.28,.1,milk);c.restore()}
 for(const p of Sim.pads){rect(p.x-p.w/2,p.z-p.d/2,p.w,p.d,.4,'#217981');rect(p.x-p.w/2,p.z-p.d/2-.2,p.w,p.d,.4,'#38c7b5');dot(p.x,p.z-.3,.83,milk);dot(p.x,p.z-.3,.6,'#40ccbb')}
 for(const b of Sim.blocks){
   const x=b.x-b.w/2,y=b.z-b.d/2;
   rect(x,y+.18,b.w,b.d,.23,'#ba634a');rect(x,y-.4,b.w,b.d+.45,.23,'#df8156');rect(x,y-.48,b.w,b.d,.24,'#ffa95d');
   rect(b.x-.22,y-.48,.44,b.d+.45,.05,'#fff0bb');rect(x+.05,b.z-.64,b.w-.1,.32,.05,'#fff0bb')
 }
 for(let j=0;j<2;j++)for(let i=0;i<20;i++)rect(-6+i*.6,-85+j*.6,.61,.61,0,(i+j)%2?ink:milk);
 const p=s.press;
 rect(-3,-58.5,6,3,.4,p.warn?'#ff594ac7':'#80576b3d');
 if(p.warn){c.fillStyle=milk;c.font='bold 2px sans-serif';c.fillText('!',-.3,-56.3)}
 c.restore();
 dot(s.x,s.z*.8+.4,1.12,'#6e414838',.42);
 c.save();c.translate(s.x,s.z*.8-.38-(s.y-1)*.43);c.scale(1+s.flat*.2,1-s.flat*.67);
 const grad=c.createRadialGradient(-.22,-.3,.05,0,0,1);
 grad.addColorStop(0,'#f7ffffb8');grad.addColorStop(.78,'#c5f6ff99');grad.addColorStop(1,'#55b6cebb');dot(0,0,1.04,'#94d7e5');dot(0,0,1,grad);
 for(const [i,m] of s.mice.entries()){
  c.save();c.translate(m.x*1.1,-.21-m.y*.62+m.z*.33+.028*Math.sin(s.time*15+i));c.rotate(-m.x*.28);
  const fur=i?'#fffbef':'#f5a353';
  for(const sign of [-1,1]){dot(sign*.216,-.23,.117,fur);dot(sign*.216,-.23,.074,pink);dot(sign*.14,.36,.073,pink)}
  dot(0,.2,.248,fur);rect(-.23,.15,.46,.105,.04,i?'#458eef':'#ec5350');dot(0,-.025,.335,fur,.29);
  dot(0,.055,.279,'#fff2d9',.19);
  for(const sign of [-1,1]){dot(sign*.145,-.023,.041,ink,.056);dot(sign*.156,-.043,.014,'white');dot(sign*.212,.055,.055,pink,.032)}
  dot(0,.025,.033,ink,.023);dot(0,.089,.026,'#b26761');c.restore()
 }
 c.strokeStyle='#ffffffda';c.lineWidth=.052;c.beginPath();c.arc(0,0,.96,0,7);c.stroke();
 c.lineWidth=.082;c.beginPath();c.arc(0,0,.84,3.74,4.38);c.stroke();dot(.6,-.5,.083,'#fff');c.restore();
 if(p.y<7){
   c.save();c.translate(0,p.z*.8-(p.y-2));dot(0,-1.5,2.75,'#e09255',1.94);
   for(let j=-1;j<=1;j++){dot(j*1.72,.02,1.04,'#f6b865');dot(j*1.72,.65,.36,milk,.29)}c.restore()
 }
 }};
}
