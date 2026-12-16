"""Interrupt the guest transport and inspect both public HUDs, using an isolated runner."""
from playwright.sync_api import sync_playwright
import os
from pathlib import Path

out = Path(os.getenv('RUNNER_OUT','/tmp/recover'))
out.mkdir(parents=True,exist_ok=True)
url = os.getenv('RUNNER_URL','http://127.0.0.1:2568/v3/')+'?view=light&mode=drill'
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),
        args=['--disable-gpu','--disable-gpu-compositing','--disable-background-timer-throttling'])
    host=b.new_page(viewport={'width':960,'height':610})
    guest=b.new_page(viewport={'width':390,'height':844})
    errors=[]
    for p in [host,guest]:
        p.on('pageerror',lambda e:errors.append(str(e)))
    guest.add_init_script("""window.WebSocket=class extends WebSocket {
        constructor(url,...args){ super(url,...args); if(url.endsWith('/v3/ws')) window.gameSocket=this }
    }""")
    host.goto(url)
    host.click('#create')
    host.wait_for_selector('#number:visible')
    guest.goto(url+'&room='+host.inner_text('#number'))
    host.click('#ready')
    guest.click('#ready')
    guest.wait_for_function("squeakReport().info.phase==='running'")
    guest.context.set_offline(True)
    guest.evaluate("gameSocket.close()")
    host.wait_for_selector('#recovery:visible')
    frozen=host.evaluate('squeakReport().state')
    host.wait_for_selector('#recovery button:last-child:visible')
    assert frozen==host.evaluate('squeakReport().state')
    host.screenshot(path=out/'wait.png')
    host.click('#recovery button:last-child')
    assert host.evaluate("document.activeElement.textContent==='继续等待'")
    host.screenshot(path=out/'confirm.png')
    host.get_by_text('继续等待',exact=True).click()
    guest.context.set_offline(False)
    guest.wait_for_selector('#recovery button.gold:visible')
    guest.click('#recovery button.gold')
    for p in [host,guest]:
        p.wait_for_function("document.querySelector('#count').textContent.includes('恢复倒计时')")
    guest.screenshot(path=out/'count.png')
    for p in [host,guest]:
        p.wait_for_function("squeakReport().info.phase==='running'")
        assert not p.is_visible('#recovery')
        assert p.evaluate('squeakReport().state.hp')==frozen['hp']
    b.close()
    assert not errors,errors
    print('PASS freeze, cancel exit, reconnect, countdown, resume')
