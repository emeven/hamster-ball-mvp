const keys = {
  ArrowLeft:'left', KeyA:'left', ArrowRight:'right', KeyD:'right',
  ArrowUp:'up', KeyW:'up', ArrowDown:'down', KeyS:'down'
};
export function bind(canvas, send, log) {
  window.addEventListener('keydown', e => {
    const action = keys[e.code];
    if (!action || e.ctrlKey || e.metaKey || e.altKey || e.target.matches('input,select')) return;
    if (e.repeat) log?.ignored('repeat',action,'keyboard',e.code)
    if (!e.repeat && send(action,undefined,'keyboard',e.code)) e.preventDefault();
  });
  let origin;
  canvas.onpointerdown = e => {
    if (!e.isPrimary) return;
    canvas.setPointerCapture(e.pointerId);
    origin = {x:e.clientX, y:e.clientY, id:e.pointerId, at:performance.now()};
  };
  canvas.onpointermove = e => {
    if (!origin || origin.id !== e.pointerId) return;
    const x = e.clientX-origin.x, y = e.clientY-origin.y;
    if (Math.max(Math.abs(x), Math.abs(y)) < 18) return;
    send(Math.abs(x)>Math.abs(y) ? (x<0?'left':'right') : (y<0?'up':'down'), origin.at, e.pointerType, 'swipe');
    origin = null;
  };
  canvas.onpointercancel = canvas.onpointerup = e => {
    if (origin?.id === e.pointerId) {
      log?.ignored(e.type==='pointercancel'?'cancel':'below-threshold',null,e.pointerType,'swipe');
      origin = null;
    }
  };
}
