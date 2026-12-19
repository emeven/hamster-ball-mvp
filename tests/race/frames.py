"""Dual Chromium SwiftShader stress comparison, not a phone FPS estimate.

Run with the runner started. GRAPHICS=auto (default), 3d, or light.
Measures game frame callbacks in the first nine seconds of the race.
"""
from playwright.sync_api import sync_playwright
import os
import statistics as st
base=os.environ.get("RACE_URL","http://127.0.0.1:2568/race/")
mode=os.getenv('GRAPHICS','auto')
script="""
window.metrics=[];
let last=0, calls=0, tris=0;
const proto=WebGL2RenderingContext.prototype;
for(const k of ['drawArrays','drawElements','drawElementsInstanced','drawArraysInstanced']){
  const draw=proto[k];proto[k]=function(...a){
    calls++;tris+=(k.includes('Arrays')?a[2]:a[1])*(k.includes('Instanced')?a.at(-1):1)/3;
    draw.apply(this,a);
  };
}
const raf=window.requestAnimationFrame;
window.requestAnimationFrame=cb=>raf.call(window,t=>{
  if(cb.name!=='frame')return cb(t);
  let now=performance.now();
  calls=tris=0;
  cb(t);
  let dt=now-last;last=now;
  if(document.body.dataset.screen!=='running')return;
  const c=document.querySelector('#game');
  metrics.push([dt,performance.now()-now,calls,Math.round(tris),c.dataset.quality]);
});
"""
with sync_playwright() as pl:
    args=['--no-sandbox','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']
    proxy={'server':os.environ['HTTPS_PROXY']} if base.startswith('https') and os.getenv("HTTPS_PROXY") else None
    b=pl.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),args=args,proxy=proxy)
    pages=[]; errors=[]
    for i in range(2):
        p=b.new_page(viewport={'width':800,'height':500} if i==0 else {'width':390,'height':844},is_mobile=bool(i),has_touch=bool(i),ignore_https_errors=True)
        p.on("pageerror",lambda e:errors.append(e.stack[:200]))
        p.set_default_timeout(90000)
        p.add_init_script(script)
        pages.append(p)
    a,c=pages
    a.goto(base+'?view='+mode);a.click('#create');a.wait_for_selector('#number:visible')
    c.goto(base+'?roomId='+a.inner_text('#number')+'&view='+mode)
    for p in pages:
        p.wait_for_selector('#ready:visible')
        if mode!='light':p.wait_for_selector('#game[data-level=r3][data-art="10"][data-cast="2"]')
    c.tap('#ready');a.click('#ready')
    for p in pages:p.wait_for_selector('body[data-screen=running]',state='attached')
    a.wait_for_timeout(9000)
    for i,p in enumerate(pages):
        data=p.evaluate('metrics')
        assert len(data)>1, 'No race frames measured'
        intervals=[r[0] for r in data]
        print('seat',i,'tier',data[-1][4],'frames',len(data),
              'fps',round(len(data)*1000/sum(intervals),1),
              'median_ms',round(st.median(intervals),1),
              'p95_ms',round(sorted(intervals)[int(len(intervals)*.95)],1),
              'over_50ms',sum(t>50 for t in intervals),
              'callback_ms',round(st.median(r[1] for r in data),1),
              'GL_draws',int(st.median(r[2] for r in data)),
              'GL_triangles',int(st.median(r[3] for r in data)))
    b.close()
    assert not errors,errors
