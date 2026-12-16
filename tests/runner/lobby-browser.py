"""Real page close, replacement and explicit leave. Use isolated six-digit rooms."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

out=Path(os.getenv('RUNNER_OUT','/tmp/lobby'))
out.mkdir(exist_ok=True,parents=True)
url=os.getenv('RUNNER_URL','http://127.0.0.1:2568/v3/')+'?view=light&diag=off'
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),
        args=['--disable-gpu','--disable-gpu-compositing','--disable-background-timer-throttling'])
    errors=[]
    def visit(w,h,room='',key='roomId'):
        p=b.new_page(viewport={'width':w,'height':h},has_touch=w<500)
        p.on('pageerror',lambda e:errors.append(str(e)))
        p.set_default_timeout(12000)
        p.goto(url+('&'+key+'='+room if room else ''))
        return p

    a=visit(1440,810)
    m=visit(390,844)
    a.click('#create')
    code=a.inner_text('#number')
    m.wait_for_selector('#create:enabled')
    m.wait_for_function("!document.querySelector('h1').getAnimations().length")
    m.screenshot(path=out/'mobile-home.png')
    m.click('#openJoin')
    m.fill('#code','001234')
    assert m.locator('.digits span').all_text_contents()==list('001234')
    m.press('#code','Backspace')
    assert m.is_disabled('#enter')
    m.fill('#code',code)
    m.screenshot(path=out/'mobile-entry.png')
    m.click('#enter')
    a.click('#ready')
    m.wait_for_selector('#swap:disabled')
    for p,name in [(a,'desktop'),(m,'mobile')]:
        p.wait_for_function("!document.querySelector('#seats').getAnimations().length")
        p.screenshot(path=out/(name+'-ready.png'))
    m.close()
    a.wait_for_selector('#number:visible')
    other=visit(320,660,code)
    other.wait_for_selector('#swap:enabled')
    assert a.inner_text('#ready')=='准备出发'
    other.click('#leave')
    other.wait_for_selector('#create:enabled')
    a.wait_for_selector('#number:visible')
    guest=visit(390,844,code)
    guest.wait_for_selector('#swap:enabled')
    a.click('#leave')
    guest.wait_for_selector('#number:visible')
    assert guest.inner_text('#number')==code
    guest.click('#leave')
    guest.wait_for_selector('#create:enabled')
    # The original code is free now. Joining by hand starts a fresh room.
    a.wait_for_selector('#create:enabled')
    a.click('#openJoin')
    a.fill('#code',code)
    a.click('#enter')
    a.wait_for_selector('#number:visible')
    assert a.inner_text('#number')==code
    a.context.grant_permissions(['clipboard-read','clipboard-write'])
    a.click('#copy')
    a.wait_for_function("document.querySelector('#share').textContent.includes('已复制')")
    link=a.evaluate('navigator.clipboard.readText()')
    assert link==url.split('?')[0]+'?roomId='+code
    a.screenshot(path=out/'by-code.png')
    # A second manual entry reaches the first player. No extra lobby is created.
    other.click('#openJoin')
    other.fill('#code',code)
    other.click('#enter')
    for page in [a,other]: page.wait_for_selector('#swap:enabled')
    third=visit(390,844,code)
    third.wait_for_selector('#joinError:visible')
    assert '已满' in third.inner_text('#joinError')
    third.screenshot(path=out/'full.png')
    for page in [other,a]:
        page.click('#leave')
        page.wait_for_selector('#create:enabled')
    # Both link formats reopen the same code after everyone leaves.
    fresh=visit(390,844,code)
    fresh.wait_for_selector('#number:visible')
    assert fresh.inner_text('#number')==code
    fresh.screenshot(path=out/'by-link.png')
    legacy=visit(1440,810,code,'room')
    for page in [fresh,legacy]: page.wait_for_selector('#swap:enabled')
    fresh.click('#ready')
    legacy.click('#ready')
    for page in [fresh,legacy]:
        page.wait_for_function("document.body.dataset.screen==='running'")
    print('PASS manual creation, copy, second manual, full lobby, roomId + room, start')
    b.close()
    assert not errors,errors
    print('PASS digits, page close, replacement, guest exit, host exit and empty lobby')
