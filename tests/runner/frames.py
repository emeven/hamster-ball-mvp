"""Render two fixed WebGL checkpoints without changing any network timings."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

out = Path(os.environ.get('RUNNER_OUT', '/tmp/squeak-frames'))
out.mkdir(exist_ok=True,parents=True)
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),
        args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
    page = browser.new_page(viewport={'width':960,'height':600})
    page.on('pageerror', lambda e: print(str(e)))
    page.goto(os.getenv('RUNNER_URL','http://127.0.0.1:2568/v3/')+'?view=3d')
    page.wait_for_selector('#create:enabled')
    page.screenshot(path=out/'menu.png')
    page.evaluate("""async () => {
      const {createView}=await import('./view/index.mjs');
      const {createState,step}=await import('./shared/sim/index.mjs');
      const {getScript}=await import('./shared/levels/index.mjs');
      const screen=document.createElement('canvas');
      screen.style.cssText='position:fixed;inset:0;width:100%;height:100%;z-index:10';
      document.body.append(screen);
      const view=createView(screen);
      window.paint=(at)=>{
        const s=createState('full');
        step(s,at,getScript('B').filter(i=>i.at<=at));
        if(s.hp!==5) throw new Error('unexpected contact');
        view.render(s,1/60);
      };
    }""")
    for name,w,h,t in [('start',800,540,0),('merge',360,720,7700)]:
        page.set_viewport_size({'width':w,'height':h})
        page.evaluate('t=>window.paint(t)',t)
        page.screenshot(path=out/(name+'.png'))
    browser.close()
