"""WebGL rear-camera capture and frame timing. Synthetic poses, real production renderer."""
import base64
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

out=Path(os.environ.get('RUNNER_OUT','/tmp/art003'))
out.mkdir(parents=True,exist_ok=True)
url=os.environ.get('RUNNER_URL','http://127.0.0.1:2568/v3/')
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),
        args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
    for label,w,h,dpr in [('mobile',390,844,2),('pc',960,540,1)]:
        p=b.new_page(viewport={'width':w,'height':h},device_scale_factor=dpr,has_touch=dpr>1)
        p.set_default_timeout(60000)
        errors=[]
        p.on('response',lambda r:print(r.status,r.url,flush=True) if r.status>=400 else None)
        p.on('pageerror',lambda e:errors.append(str(e)))
        p.on('console',lambda m:print(m.type,m.text[:140],flush=True) if m.type in ['warning','error'] else None)
        # Only replace the outer test harness. Use the actual app's import map, scene and assets.
        def isolate(route):
            res=route.fetch()
            route.fulfill(response=res,body=res.text().split('<script type="module"')[0]+'<style>body>:not(canvas){display:none!important}</style></body></html>')
        p.route(url,isolate)
        p.goto(url)
        p.evaluate("""async()=>{
          const {createView}=await import('./view/index.mjs');
          const {createRun}=await import('./shared/sim/index.mjs');
          const canvas=document.querySelector('canvas');
          const view=createView(canvas);
          window.draw=(patch={},dt)=>{
            const state=Object.assign(createRun('full'),patch);
            view.render(state,dt,null,patch.won===true);
            return {...view.projection(),pixels:[canvas.width,canvas.height]};
          };
          draw();
        }""")
        p.wait_for_selector('[data-cast="2"]',state='attached')
        p.wait_for_selector('[data-mall="a3e"]',state='attached')
        p.wait_for_selector('[data-level="r3"]',state='attached')
        result=p.evaluate("""async()=>{
          const frames=[];
          const gl=document.querySelector('canvas').getContext('webgl2');
          const sample=new Uint8Array(4);
          let last;
          const initial=[gl.canvas.width,gl.canvas.height];
          for(let i=0;i<54;i++){
            const now=await new Promise(requestAnimationFrame);
            if(i>=24) frames.push(now-last);
            draw({t:i*16.67,s:i*.133},(now-last)/1000);
            last=now;
            // Force submission to finish in this diagnostic only.
            gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,sample);
          }
          frames.sort((a,b)=>a-b);
          return {initial,frames:frames.length,p50:frames[14],p95:frames[28],...draw()};
        }""")
        print(label,result,flush=True)
        (out/(label+'.json')).write_text(json.dumps(result))
        for clip,state in [
            ('Fork03',dict(t=8300,s=67.87,x=1.25)),('Market',dict(t=18200,s=154)),
            ('Checkout',dict(t=59500,s=581)),('Exit',dict(t=87600,s=933)),
            ('Idle',dict(countdownMs=2000)),('Run',dict(t=1200)),('Jump',dict(t=1575,jumpAt=1200,landAt=1950,pose='jump',y=1)),
            ('FastFall',dict(t=1650,dropAt=1575,landAt=1725,pose='drop',y=.43)),
            ('Crouch',dict(t=2025,crouchAt=1725,pose='crouch',height=.34)),
            ('Hit',dict(t=2900,hitAt=2750,hp=4)),('Left',dict(t=3800,x=-1.25)),('Right',dict(t=4200,x=1.25))]:
            # Prime the transition at its real phase boundary before capturing.
            data=p.evaluate("""state=>{
              draw({...state,t:Math.max(0,(state.t||0)-70)});
              draw(state);
              return document.querySelector('canvas').toDataURL();
            }""",state)
            (out/(label+'-'+clip+'.png')).write_bytes(base64.b64decode(data.split(',')[1]))
        # The win shot looks backwards. A restart must restore the original
        # fixed heading and track the actual ball, including partial turns.
        p.evaluate('draw({t:100000,s:1105,mode:"full",won:true})')
        follow=1 if label=='mobile' else .35
        for x in [0,-.625,-1.25,-.625,0,.625,1.25,.625,0]:
            sample=p.evaluate('x=>draw({x,t:8300,s:67.87,mode:"full"})',x)
            assert abs(sample['camera'][0]-x*follow)<1e-6,sample
            if label=='mobile':
                assert abs(sample['ballX']-w/2)<2,sample
        assert not errors,errors
        p.close()
    b.close()
