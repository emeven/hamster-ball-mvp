"""Hold one 3D download past the start. Run with the runner server up."""
import os
from playwright.sync_api import sync_playwright

base = os.getenv('RACE_URL', 'http://127.0.0.1:2568/race/')
proxy = os.getenv('HTTPS_PROXY') if base.startswith('https:') else None
args = ['--no-sandbox', '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
        '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']


def check(browser, asset, host_slow):
    errors = []
    fast = browser.new_page(viewport={'width': 800, 'height': 500}, ignore_https_errors=True)
    slow = browser.new_page(viewport={'width': 390, 'height': 844}, is_mobile=True,
                            has_touch=True, ignore_https_errors=True)
    for p in (fast, slow):
        p.set_default_timeout(60000)
        p.on('pageerror', lambda error: errors.append(error.stack[:330]))
    slow.add_init_script("""
        const read = window.fetch;
        window.fetch = async (path, options) => {
            if (String(path).endsWith('%s'))
                await new Promise(resolve => window.releaseAsset = resolve);
            return read(path, options);
        };
    """ % asset)
    try:
        host, guest = (slow, fast) if host_slow else (fast, slow)
        host.goto(base + ('?view=3d' if host_slow else '?view=light'))
        host.click('#create')
        host.wait_for_selector('#number:visible')
        code = host.inner_text('#number')
        guest.goto(base + '?roomId=' + code + ('&view=light' if host_slow else ''))
        fast.click('#ready')
        slow.wait_for_function("document.querySelector('#seats').textContent.includes('对手 · 已准备')")
        slow.wait_for_function('!!window.releaseAsset')
        slow.wait_for_selector('#game[data-mall=a3e]' if host_slow else '#game[data-level=r3]')
        print(asset, 'host slow' if host_slow else 'guest slow', fast.inner_text('#ready'),
              slow.inner_text('#seats'), slow.inner_text('#ready'), slow.is_enabled('#ready'))
        assert slow.is_enabled('#ready') and slow.inner_text('#ready') == '准备出发'
        slow.tap('#ready')
        for p in (fast, slow):
            p.wait_for_selector('body[data-screen=running]', state='attached')
        slow.wait_for_function("Number(document.querySelector('#seeds').textContent) > 0")
        level = slow.get_attribute('#game', 'data-level')
        assert level == ('base' if host_slow else 'r3'), level
        assert not slow.get_attribute('#game', 'data-art')
        print('running before release', level, slow.inner_text('#pace'), slow.inner_text('#seeds'))
        slow.evaluate('releaseAsset()')
        slow.wait_for_selector('#game[data-level=r3][data-art="10"][data-cast="2"]')
        assert slow.get_attribute('body', 'data-screen') == 'running'
        assert slow.get_attribute('#game', 'data-player') == ('0' if host_slow else '1')
        assert slow.inner_text('#number') == code
        fast.click('#exitRun')
        fast.click('#confirmExit')
        slow.wait_for_selector('#invite:visible')
        assert not errors, errors
        print('R3 + art restored in play, peer exit OK')
    finally:
        fast.context.close()
        slow.context.close()
        if errors:
            print(errors)


with sync_playwright() as pl:
    b = pl.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN', '/usr/bin/chromium'),
                           args=args, proxy={'server': proxy} if proxy else None)
    check(b, '/art-004/fx/Pickup.glb', False)
    check(b, '/level-004/districts.glb', True)
    b.close()
