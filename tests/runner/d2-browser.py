"""Exercise asset success/fallback and actual keyed movement at a small WebGL viewport."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

out=Path(os.environ.get('RUNNER_OUT','/tmp/d2-browser'))
out.mkdir(parents=True,exist_ok=True)
url=os.environ.get('RUNNER_URL','http://127.0.0.1:2568/v3/')+'?view=3d&mode=drill&diag=off'
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),
        args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
    for fallback in [False,True]:
        p=b.new_page(viewport={'width':640,'height':420})
        p.set_default_timeout(60000)
        errors=[]
        p.on('pageerror',lambda e:errors.append(str(e)))
        if fallback:
            p.route('**/assets/characters/*.glb',lambda r:r.abort())
        p.goto(url)
        expected='0' if fallback else '2'
        p.wait_for_selector('#game[data-cast="'+expected+'"]',state='attached')
        p.click('#solo')
        p.wait_for_function("document.body.dataset.screen==='running'")
        p.keyboard.press('ArrowLeft')
        p.wait_for_function('squeakReport().state.target===-1')
        p.screenshot(path=out/('fallback.png' if fallback else 'run.png'))
        assert not errors,errors
        print('PASS characters',expected,'left lane',flush=True)
        p.close()
    b.close()
