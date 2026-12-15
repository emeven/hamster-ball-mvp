"""Two isolated Chromium contexts. Start pnpm runner first. Outputs stay outside git."""
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

out = Path(os.environ.get('RUNNER_OUT', '/tmp/squeak-frames'))
out.mkdir(exist_ok=True, parents=True)
url = os.environ.get('RUNNER_URL', 'http://127.0.0.1:2568/v3/')
graphics = os.environ.get('RUNNER_VIEW','light')
errors = []
with sync_playwright() as pw:
    browser = pw.chromium.launch(
        executable_path=os.environ.get('CHROMIUM_BIN', '/usr/bin/chromium'),
        args=(['--disable-gpu','--disable-gpu-compositing'] if graphics=='light' else ['--use-gl=angle','--use-angle=swiftshader'])+['--no-sandbox',
              '--enable-unsafe-swiftshader', '--disable-backgrounding-occluded-windows',
              '--disable-renderer-backgrounding', '--disable-background-timer-throttling'])
    host = browser.new_page(viewport={'width': 800, 'height': 540})
    guest = browser.new_page(viewport={'width': 360, 'height': 640}, has_touch=True)
    for p in [host,guest]:
        p.on('pageerror', lambda x: (print(x,flush=True),errors.append(str(x))))
        p.on('console', lambda x: print(x.text[:240]) if x.type=='error' else None)
        p.set_default_timeout(30000)
    host.goto(url+'?mode=sample&view='+graphics)
    print(host.title(),host.locator('body').inner_text()[:100],flush=True)
    host.wait_for_selector('#create:enabled')
    host.screenshot(path=out/'home.png')
    host.click('#create')
    host.wait_for_function('window.squeakReport()?.info.players===1')
    code=host.inner_text('#number')
    guest.goto(url+'?room='+code+'&view='+graphics)
    host.click('#swap')
    for p,role in [(guest,'A'),(host,'B')]:
        p.wait_for_function("window.squeakReport()?.info.role==='"+role+"'")
        p.screenshot(path=out/(role+'-room.png'))
        p.click('#ready')
    # Dispatch the same keys through the normal browser input handlers.
    for page in [host,guest]:
        page.evaluate("""async () => {
          const {getScript} = await import('./shared/levels/index.mjs');
          const report = window.squeakReport();
          const script = getScript('A',{mode:'sample'}).filter(i=>i.role===report.info.role);
          const timer = setInterval(()=>{
            const {state,metrics,info}=window.squeakReport();
            if(info.phase!=='running') return;
            while(script.length && script[0].at<=state.t+metrics.waitMs) {
              const key=script.shift().action;
              document.body.dispatchEvent(new KeyboardEvent('keydown',{
                code:'Arrow'+key[0].toUpperCase()+key.slice(1), bubbles:true}));
            }
            if(!script.length) clearInterval(timer);
          },8)
        }""")
    host.wait_for_function('window.squeakReport().state.t>6000',polling=100)
    for p,role in [(guest,'A'),(host,'B')]:
        p.screenshot(path=out/(role+'-run.png'))
    reports=[]
    for p,role in [(guest,'A'),(host,'B')]:
        p.wait_for_function("['won','lost'].includes(window.squeakReport().info.phase)")
        data=p.evaluate('window.squeakReport()')
        reports.append(data)
        print(role,data['info']['phase'],data['state']['hp'],data['metrics'],flush=True)
        (out/(role+'.json')).write_text(json.dumps(data))
    assert reports[0]['state']==reports[1]['state']
    assert not errors,errors
    assert all(r['graphics']==('Canvas' if graphics=='light' else 'WebGL 2') for r in reports)
    assert reports[0]['state']['status']=='won'
    for p in [host,guest]:
        p.click('#ready')
    host.wait_for_function("window.squeakReport().info.round===2 && window.squeakReport().info.phase==='running'")
    browser.close()
    assert all(r['state']['hp']==5 and r['metrics']['rejected']==0 for r in reports)
