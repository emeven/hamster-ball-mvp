"""RUNNER_URL=http://127.0.0.1:2568/v3/ python3 tests/runner/r3-entry-browser.py

Exercise the real full route and the roomId-only invite. Set RUNNER_SMOKE=1
to run just the unmodified two-browser game (no simulated failures).
"""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

base = os.getenv('RUNNER_URL', 'http://127.0.0.1:2568/v3/')
out = Path(os.getenv('RUNNER_OUT', '/tmp/r3-entry'))
out.mkdir(parents=True, exist_ok=True)
smoke = os.getenv('RUNNER_SMOKE') == '1'
errors = []
district = '**/level-004/districts.glb'
r3 = '#game[data-level="r3"][data-mall="a3e"][data-cast="2"]'

with sync_playwright() as pw:
    def launch():
        return pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),
            args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader',
                  '--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding',
                  '--disable-background-timer-throttling'])

    browser, guest = launch(), launch()
    def page(mobile=False, reject='false'):
        p = (guest if mobile else browser).new_page(viewport=({'width':360,'height':640} if mobile else
                                       {'width':640,'height':420}), has_touch=mobile)
        p.set_default_timeout(60000)
        p.on('pageerror', lambda e: errors.append(str(e)))
        if reject != 'false':
            # Reject only the specified WebGL capability. All successful
            # contexts, rendering, downloads and WebSockets are real.
            p.add_init_script("""
                const get = HTMLCanvasElement.prototype.getContext
                HTMLCanvasElement.prototype.getContext = function(kind, options) {
                  if (this.id==='game' && kind==='webgl2' && ("""+reject+""")) return null
                  return get.call(this,kind,options)
                }""")
        return p

    a = page()
    b = page(True, 'false' if smoke else 'options?.failIfMajorPerformanceCaveat')
    a.goto(base)
    a.click('#create')
    a.wait_for_function('squeakReport()?.info.players===1')
    invite = base+'?roomId='+a.inner_text('#number')
    pending = []
    if not smoke:
        b.route(district, lambda route: pending.append(route))
    b.goto(invite,wait_until='domcontentloaded')
    # The shared rewards module awaits pickups.json at import time. On a
    # cold invite DOMContentLoaded can precede the game's report function.
    b.wait_for_function('window.squeakReport?.()?.info.players===2')
    if not smoke:
        b.wait_for_selector('#game[data-mall="a3e"]',state='attached')
        assert b.is_disabled('#ready') and b.is_disabled('#solo')
        assert len(pending)==1
        pending.pop().continue_()
    for p in [a,b]:
        summary = p.evaluate('()=>[squeakReport().graphics,squeakReport().info.mode]')
        print('room', summary, flush=True)
        assert summary == ['WebGL 2','full'],summary
        p.wait_for_selector('#ready:enabled')
        assert p.locator(r3).count(), 'full game enabled before 3D assets'
        p.click('#ready')
    for p, name in [(a,'host'), (b,'invite')]:
        p.wait_for_function("""()=>squeakReport().info.phase==='running' &&
          squeakReport().state.rewards && !document.querySelector('#tally').hidden &&
          document.querySelector('#sunflower').textContent.includes('瓜子')""")
        assert p.locator(r3).count()
        print('PASS',name,'3D full, two characters, districts, rewards',flush=True)
    # A software WebGL screenshot can outlast an unattended run. Assert
    # both live HUDs before either screen capture blocks the test driver.
    for p, name in [(a,'host'), (b,'invite')]:
        p.screenshot(path=out/(name+'.png'))
        print(p.evaluate("""()=>{const {info,metrics,timeline} = squeakReport()
          return {phase:info.phase, longFrames:metrics.longFrames, rtt:metrics.rtt,
            pauses:timeline.filter(t=>t.kind==='phase' && t.phase==='paused').map(t=>t.reason)}}"""))
    a.close()
    guest.close()

    if not smoke:
        for file in ['level-003/mall.glb','level-004/districts.glb','level-004/districts.json']:
            p = page()
            attempts = []
            def first_error(route):
                attempts.append(1)
                if len(attempts)==1:
                    route.fulfill(status=503, body='temporarily unavailable')
                else:
                    route.continue_()
            p.route('**/'+file, first_error)
            p.goto(base)
            p.wait_for_selector('#solo:enabled')
            assert p.locator(r3).count(), (file,len(attempts))
            assert len(attempts)==2
            print('PASS transient',file,flush=True)
            p.close()

        p = page()
        attempts = []
        def unavailable(route):
            attempts.append(1)
            route.abort()
        p.route(district,unavailable)
        p.goto(base)
        p.wait_for_selector('#solo:enabled')
        assert len(attempts)==2 and not p.locator(r3).count()
        p.wait_for_function("document.querySelector('#net').textContent.includes('简化')")
        print('PASS persistent failure bounded and visible',flush=True)
        p.close()

        for query in ['', '?view=light']:
            p = page(reject='true' if not query else 'false')
            p.goto(base+query)
            p.click('#solo')
            p.wait_for_selector('#tally:visible')
            assert p.evaluate("squeakReport().graphics==='Canvas' && !!squeakReport().state.rewards")
            assert '轻量' in p.inner_text('#net')
            print('PASS Canvas',query or 'no WebGL 2',flush=True)
            p.close()
    browser.close()
    assert not errors, errors
