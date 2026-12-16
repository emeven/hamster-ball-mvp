"""GD-004 real room checks, fresh browser contexts each round. No private server hooks."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

out = Path(os.getenv('RUNNER_OUT','/tmp/f2'))
out.mkdir(exist_ok=True,parents=True)
url = os.getenv('RUNNER_URL','http://127.0.0.1:2568/v3/')
errors = []
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),
        args=(['--disable-gpu','--disable-gpu-compositing'] if os.getenv('RUNNER_VIEW','light')=='light' else [])+['--no-sandbox','--disable-renderer-backgrounding','--disable-background-timer-throttling',
              '--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
    for i in range(3):
        desktop, phone = pages = [browser.new_page(viewport={'width':w,'height':h},has_touch=w<500)
                                  for w,h in [(1440,810),(390,844)]]
        host,guest = pages[::1 if i%2==0 else -1]
        for p in pages:
            p.on('pageerror',lambda e: errors.append(str(e)))
            p.set_default_timeout(30000)
            p.goto(url+'?mode=sample&view='+os.getenv('RUNNER_VIEW','light'))
            p.wait_for_selector('#create:enabled')
        def capture(label):
            for p,name in zip(pages,['pc','phone']):
                p.screenshot(path=out/f'{i}-{name}-{label}.png')
        capture('home')
        host.click('#create')
        host.wait_for_selector('#number:visible')
        guest.click('#openJoin')
        guest.fill('#code',host.inner_text('#number'))
        guest.wait_for_selector('#enter:enabled')
        capture('invite')
        guest.click('#enter')
        host.click('#swap')
        host.wait_for_function("squeakReport().info.role==='B'")
        guest.wait_for_function("squeakReport().info.role==='A'")
        host.click('#ready')
        for p in pages:
            p.wait_for_selector('#swap:disabled')
        assert host.inner_text('#ready')=='取消准备'
        assert guest.inner_text('#ready')=='准备出发'
        capture('locked')
        host.click('#ready')
        for p in pages:
            p.wait_for_selector('#swap:enabled')
        guest.click('#swap')
        host.wait_for_function("squeakReport().info.role==='A'")
        guest.wait_for_function("squeakReport().info.role==='B'")
        guest.click('#ready')
        host.wait_for_selector('#swap:disabled')
        host.click('#ready')
        for p in pages:
            p.wait_for_function("squeakReport().info.phase==='countdown'")
            assert not p.is_visible('#ready')
        capture('countdown')
        for p in pages:
            p.wait_for_function("squeakReport().info.phase==='running'")
        capture('run')
        for p in pages:
            p.close()
        print('PASS',i,flush=True)
    browser.close()
assert not errors,errors
