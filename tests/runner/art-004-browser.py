"""Isolated WebGL frames on the real /v3/ scene. Software timings are not phone FPS."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

url=os.getenv('RUNNER_URL','http://127.0.0.1:2568/v3/')
out=Path(os.getenv('RUNNER_OUT','/tmp/art004'))
out.mkdir(parents=True,exist_ok=True)
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),
        args=['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader'])
    p=b.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
    errors=[]
    loaded=[]
    p.on('pageerror',lambda e: errors.append(e.stack))
    p.on('response',lambda r:loaded.append(r.url) if r.url.endswith('.glb') else None)
    p.route('**/main.mjs',lambda route:route.fulfill(body='',content_type='text/javascript'))
    p.goto(url)
    p.evaluate("""async()=>{
      const {createView}=await import('./view/index.mjs');
      const {rewardHUD}=await import('./reward-hud.mjs');
      const {createFeedback}=await import('./feedback.mjs');
      const {createRun}=await import('./shared/sim/index.mjs');
      const $=id=>document.getElementById(id);
      const v=createView($('game'));
      await v.ready;
      const gl=$('game').getContext('webgl2'), pixel=new Uint8Array(4);
      let calls=0,triangles=0;
      for(const name of ['drawElements','drawArrays','drawElementsInstanced','drawArraysInstanced']){
        const original=gl[name];
        gl[name]=function(...args){
          calls++;
          const count=args[name.includes('Elements')?1:2];
          triangles+=count*(name.includes('Instanced')?args.at(-1):1)/3;
          return original.apply(this,args);
        }
      }
      $('hud').hidden=false;
      $('notice').hidden=$('panel').hidden=true;
      $('mark').hidden=$('exitRun').hidden=false;
      document.body.className='playing';
      document.body.dataset.screen='running';
      $('net').textContent='160 ms';
      $('progress').style.width='63%';
      $('distance').textContent='63%';
      window.draw=(kind,age=0)=>{
        const s=createRun(), f=createFeedback(), r=s.rewards;
        const t=61000+age;
        Object.assign(s,{s:698,t,x:-1.25});
        Object.assign(r,{score:12580,combo:42,energy:63,seeds:105,taken:['p28']});
        if(kind==='open') f.confirm({type:'item',id:1,at:61000,object:'p28',result:'bomb'});
        if(kind==='last'||kind==='burst') {
          r.item='shield';r.burstAt=kind==='last'?57000:61000;r.bursts=1;
          f.confirm({type:'seed',id:1,at:t-80,object:'s1',combo:42});
        }
        if(kind==='pull') {s.s=185.4;r.item='magnet';r.expires=t+5000;}
        if(kind==='guard') r.item='shield';
        if(kind==='break') f.confirm({type:'shield',id:1,at:61000,obstacle:'28-1:0'});
        if(kind==='fork') {s.s=695.2;r.taken=[];}
        if(kind==='jump') {
          Object.assign(s,{pose:'jump',y:.85,jumpAt:t-250,landAt:t+500});
          f.confirm({type:'team',id:1,at:t-100,points:100,group:28});
        }
        const fx=f.frame(s);
        calls=triangles=0;
        const start=performance.now();
        v.render(s,.016,null,false,fx);
        rewardHUD(s,fx);
        gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
        return {calls,triangles,ms:performance.now()-start,error:gl.getError()};
      }
    }""")
    assert p.locator('#game[data-level="r3"][data-art="10"][data-cast="2"]').count()
    assert len([u for u in loaded if '/art-004/' in u])==12 and not any('/characters/' in u for u in loaded)
    for w,h in [(390,844),(320,568),(844,390)]:
        p.set_viewport_size({'width':w,'height':h})
        p.wait_for_timeout(100)
        for kind,age in [('fork',0),('open',330),('last',650),('jump',200)]:
            result=p.evaluate('args=>draw(...args)',[kind,age])
            assert result['error']==0
            p.screenshot(path=out/f'{w}-{kind}.png')
    p.set_viewport_size({'width':390,'height':844})
    p.wait_for_timeout(100)
    for kind in ['base','guard','burst','pull','break','open']:
        samples=p.evaluate("""kind=>Array.from({length:12},(_,i)=>draw(kind,i*16))""",kind)
        assert all(s['error']==0 for s in samples)
        ms=sorted(s['ms'] for s in samples[2:])
        print(kind,'calls',max(s['calls'] for s in samples),'triangles',max(s['triangles'] for s in samples),
              '10 frames, median/max ms',round((ms[4]+ms[5])/2,2),round(ms[-1],2),flush=True)
    b.close()
    assert not errors,errors
