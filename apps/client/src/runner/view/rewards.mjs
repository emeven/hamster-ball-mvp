import * as T from 'three';

// Replace this factory with ART/UI objects without touching the pickup volumes.
export function itemBadge(type) {
  const page=document.createElement('canvas');
  page.width=page.height=128;
  const c=page.getContext('2d');
  const color={magnet:'#ee5439',double:'#008977',shield:'#007ace',mystery:'#8343b7'}[type];
  c.beginPath(); c.arc(64,64,55,0,Math.PI*2);
  c.fillStyle=color; c.fill();
  c.lineWidth=9; c.strokeStyle='#fff0b0'; c.stroke();
  c.fillStyle=c.strokeStyle='white';
  c.lineJoin='round';
  if(type==='shield'){
    c.beginPath();c.moveTo(64,30);c.lineTo(92,41);
    c.quadraticCurveTo(94,80,64,98);
    c.quadraticCurveTo(34,80,36,41);c.closePath();c.stroke();
  } else if(type==='magnet'){
    c.lineWidth=17;c.beginPath();c.moveTo(39,35);c.lineTo(39,68);
    c.arc(64,68,25,Math.PI,0,true);c.lineTo(89,35);c.stroke();
    c.fillStyle='#562517';c.fillRect(30,48,18,6);c.fillRect(80,48,18,6);
  } else {
    c.font='900 65px sans-serif'; c.textAlign='center'; c.textBaseline='middle';
    c.fillText(type==='double'?'×2':'?',64,68);
  }
  const map=new T.CanvasTexture(page);
  map.colorSpace=T.SRGBColorSpace;
  const obj=new T.Sprite(new T.SpriteMaterial({map,depthWrite:false}));
  obj.scale.setScalar(.72);
  return obj;
}
