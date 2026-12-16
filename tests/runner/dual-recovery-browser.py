"""Two players press reconnect together while the WS transport is still open."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

out=Path(os.getenv('RUNNER_OUT','/tmp/dual-recovery'))
out.mkdir(parents=True,exist_ok=True)
offline=os.getenv('DUAL_OFFLINE')=='1'
url=os.getenv('RUNNER_URL','http://127.0.0.1:2568/v3/')+'?view=light&mode=drill&diag=off'
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),
        args=['--disable-gpu','--disable-gpu-compositing','--disable-background-timer-throttling'])
    a,c=pages=[b.new_page(viewport={'width':w,'height':h}) for w,h in [(960,610),(390,844)]]
    errors=[]
    for p in pages:
        p.on('pageerror',lambda error:errors.append(str(error)))
        p.add_init_script("""window.connections=0;
        window.WebSocket=class extends WebSocket {
          constructor(url,...args){
            super(url,...args);
            if(url.endsWith('/v3/ws')){window.connections++;window.gameSocket=this}
          }
          send(packet){
            const m=JSON.parse(packet);
            if(window.silent && m.type==='probe' && m.id!=null)return;
            super.send(packet);
          }
        }""")
    a.goto(url)
    a.click('#create')
    a.wait_for_selector('#number:visible')
    c.goto(url+'&roomId='+a.inner_text('#number'))
    for p in pages:p.click('#ready')
    for p in pages:
        p.wait_for_function("document.body.dataset.screen==='running'")
        p.evaluate('window.silent=true')
    if offline:
        for p in pages:
            p.context.set_offline(True)
            p.evaluate('gameSocket.close()')
    for p in pages:p.wait_for_selector('#recovery button.gold:visible')
    frozen=a.evaluate('squeakReport().state')
    for p in pages:
        if not offline:assert p.evaluate('squeakReport().state')==frozen
        p.screenshot(path=out/('pause-'+p.evaluate('squeakReport().info.role')+'.png'))
    if offline:
        for p in pages:p.context.set_offline(False)
    # First simultaneous press. Try again whenever the UI offers it.
    for p in pages:
        p.evaluate("""()=>{window.silent=false;window.clicks=0;
          const button=document.querySelector('#recovery button.gold');
          function retry(){
            if(button.getClientRects().length && !button.disabled){button.click();window.clicks++}
          }
          retry();window.repeatRetry=setInterval(retry,2700);
        }""")
    try:
        a.wait_for_function("document.body.dataset.screen==='running'",timeout=13500)
        c.wait_for_function("document.body.dataset.screen==='running'",timeout=3000)
    finally:
        for p in pages:
            print(p.evaluate("""()=>{clearInterval(repeatRetry);
              const {info,state}=squeakReport();
              return [info.phase,info.generation,info.planVersion,connections,clicks,state.t,state.hp]}"""),flush=True)
    for p in pages:
        assert p.evaluate('clicks>=1')
        assert p.evaluate('connections>1' if offline else 'connections===1')
        assert p.evaluate('squeakReport().state.hp')==frozen['hp']
        assert p.evaluate('squeakReport().info.generation')==1
    a.keyboard.press('ArrowRight')
    c.keyboard.press('ArrowUp')
    for p in pages:
        p.wait_for_function("squeakReport().state.target===1 && squeakReport().state.jumpAt>0")
        p.screenshot(path=out/('resumed-'+p.evaluate('squeakReport().info.role')+'.png'))
    b.close()
    assert not errors,errors
    print('PASS one pause, simultaneous retry, one resume, both inputs')
