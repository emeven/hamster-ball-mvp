"""Two browser contexts on /v3/. Exercise both roles and rejoin via the original link."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

base = os.getenv('RUNNER_URL','http://127.0.0.1:2568/v3/')
out = Path(os.getenv('RUNNER_OUT','/tmp/runner-leave'))
out.mkdir(parents=True,exist_ok=True)
errors = []

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),
        args=['--no-sandbox','--disable-webgl',
              '--disable-background-timer-throttling','--disable-renderer-backgrounding',
              '--disable-backgrounding-occluded-windows'])
    def page(mobile=False):
        p = b.new_page(viewport={'width':360,'height':740} if mobile else {'width':920,'height':560},
                       has_touch=mobile,is_mobile=mobile)
        p.set_default_timeout(60000)
        p.on('pageerror',lambda e:errors.append(str(e)))
        return p

    a,guest = page(),page(True)
    a.goto(base,wait_until='domcontentloaded')
    a.click('#create')
    a.wait_for_selector('#number:visible')
    room = a.text_content('#number')
    invite = base+'?roomId='+room
    guest.goto(invite,wait_until='domcontentloaded')

    def start(p,q):
        for user in (p,q):
            user.wait_for_selector('#ready:enabled')
            assert not user.evaluate('squeakReport().info.ready')
            user.click('#ready')
        for user in (p,q):
            user.wait_for_function("squeakReport().info.phase==='running'")
            assert user.is_visible('#exitRun')
            assert user.evaluate("squeakReport().info.mode==='full' && squeakReport().state.rewards.score===0")
            assert user.evaluate("()=>{const rect=document.querySelector('.tools').getBoundingClientRect();return rect.left>=0 && rect.right<=innerWidth}")
        print('PASS full run',flush=True)

    def leave(p,q,label):
        p.click('#exitRun')
        p.wait_for_selector('#exitPrompt[open]')
        assert p.evaluate("document.activeElement.id==='stay'")
        p.screenshot(path=out/(label+'-prompt.png'))
        p.click('#confirmExit')
        q.wait_for_selector('#peerLeft:visible')
        assert q.is_visible('#invite') and q.is_visible('#copy')
        assert q.text_content('#number')==room
        assert not q.is_visible('#hud') and not q.is_visible('#exitPrompt')
        assert q.evaluate("""()=>{const {info,state}=squeakReport()
          return info.phase==='waiting' && info.players===1 && !info.ready && !info.otherReady &&
            state.t===0 && state.s===0 && !state.rewards.item && !state.rewards.seeds && !state.rewards.score}""")
        q.screenshot(path=out/(label+'-wait.png'))
        p.wait_for_selector('#home:visible')
        q.wait_for_selector('#peerLeft',state='hidden',timeout=5000)
        print('PASS',label,'exit, original room, 1/2, reset and toast',flush=True)

    start(a,guest)
    guest.click('#exitRun')
    guest.click('#stay')
    assert not guest.is_visible('#exitPrompt')
    assert a.evaluate('squeakReport().info.players===2')
    leave(guest,a,'guest')
    guest.close()
    replacement = page(True)
    replacement.goto(invite,wait_until='domcontentloaded')
    start(a,replacement)
    replacement.click('#exitRun')
    leave(a,replacement,'host')
    b.close()
    assert not errors,errors
