"""Check both views of the same deterministic seam and mirrored starts."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
out=Path(os.getenv('RACE_OUT','/tmp/race-seam'))
out.mkdir(parents=True,exist_ok=True)
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),
        args=['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader'])
    p=browser.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
    errors=[]
    p.on('pageerror',lambda e: errors.append(e.stack))
    p.route('**/main.mjs',lambda r:r.fulfill(body='',content_type='text/javascript'))
    p.goto('http://127.0.0.1:2568/race/')
    p.evaluate("""async()=>{
      const {createView}=await import('/v3/view/index.mjs');
      const {race}=await import('./scene.mjs');
      const {project}=await import('./present.mjs');
      const {startRace}=await import('/v3/shared/race/sim.mjs');
      const {rewardHUD}=await import('/v3/reward-hud.mjs');
      const $=id=>document.getElementById(id);
      const v=createView($('game'),()=>{},{race});
      await v.ready;
      document.body.className='playing';
      for(const id of ['panel','home','rival','pace']) $(id).hidden=true;
      $('hud').hidden=false;
      window.draw=(i,s)=>{
        const w=startRace();
        w.t=100200;
        for(const p of w.players){
          p.t=w.t;p.s=s+3*p.i;
          p.x=p.i?0:-1.25;
        }
        const a=project(w,i,w.t,[]),fx={t:w.t,age:1e5,ratio:1,burst:false};
        const gl=$('game').getContext('webgl2');
        v.render(a,.016,null,false,fx);
        rewardHUD(a,fx);
        return [a.other.s-a.s,a.onScreen,gl.getError(),v.projection().camera[0]];
      }
    }""")
    for w,h in [(390,844),(844,390)]:
        p.set_viewport_size({'width':w,'height':h})
        for i in [0,1]:
            for s in (1103,1105):
                delta,visible,error,x=p.evaluate('args=>draw(...args)',[i,s])
                assert delta==(3 if i==0 else -3) and error==0
                assert (x<0 if i==0 else x==0)
                p.screenshot(path=out/f'{w}-{i}-{s}.png')
                print(w,i,s,delta,visible,error,x)
                if not i: assert visible
    assert not errors,errors
    browser.close()
