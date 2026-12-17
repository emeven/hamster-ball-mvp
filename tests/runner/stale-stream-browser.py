"""#84563544. RUNNER_URL=http://127.0.0.1:2568/v3/ python3 tests/runner/stale-stream-browser.py"""
import os
from playwright.sync_api import sync_playwright

url = os.getenv('RUNNER_URL', 'http://127.0.0.1:2568/v3/') + '?mode=drill&view=light&diag=off'
# Slow only A's original game downlink, in order. Send and receive on real
# WebSockets. The relay, B, and a replacement primary are not intercepted.
init = """
window.wire = {joins:0, sync:0, stale:0, inputs:0}
window.WebSocket = class extends WebSocket {
  send(packet) {
    const m = JSON.parse(packet)
    if(m.type==='join') this.primary=++wire.joins
    if(m.type==='sync') wire.sync++
    if(m.type==='input') wire.inputs++
    super.send(packet)
  }
  set onmessage(handler) {
    let due = 0
    super.onmessage=e=>{
      if(!window.congest || this.primary!==1) return handler(e)
      const now=performance.now()
      due=Math.max(due+160,now+2250)
      setTimeout(()=>{
        if(this.readyState!==1) return
        if(JSON.parse(e.data).type==='snap') wire.stale++
        handler(e)
      },due-now)
    }
  }
}
"""

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),
        args=['--disable-gpu','--no-sandbox','--disable-background-timer-throttling',
              '--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding'])
    a,b = [browser.new_page(viewport={'width':w,'height':h}) for w,h in [(900,640),(390,844)]]
    errors = []
    for page in (a,b):
        page.add_init_script(init)
        page.on('pageerror',lambda error:errors.append(str(error)))
        page.set_default_timeout(35000)
    a.goto(url)
    a.click('#create')
    a.wait_for_function('squeakReport()?.info.players===1')
    b.goto(url+'&roomId='+a.inner_text('#number'))
    a.wait_for_function('squeakReport()?.info.players===2')
    for page in (a,b):
        page.click('#ready')
    a.wait_for_function('squeakReport().state.t>=1000')
    a.evaluate('window.congest=true')
    b.wait_for_function("squeakReport().info.phase==='paused'")
    a.wait_for_function('wire.stale>=3 && wire.sync>=1')
    a.keyboard.press('ArrowLeft')
    assert a.evaluate('wire.inputs')==0
    a.wait_for_function("wire.joins===2 && squeakReport().info.phase==='paused' && squeakReport().info.generation===1")
    frozen=b.evaluate('squeakReport().state')
    a.wait_for_function('t=>squeakReport().state.t===t',arg=frozen['t'])
    assert a.evaluate('squeakReport().state')==frozen
    for page in (a,b):
        page.wait_for_function("squeakReport().info.phase==='running'")
        assert page.evaluate('squeakReport().info.generation')==1
    a.keyboard.press('ArrowRight')
    b.keyboard.press('ArrowUp')
    for page in (a,b):
        page.wait_for_function('squeakReport().state.x===1.25 && squeakReport().state.jumpAt>0')
        assert page.evaluate('squeakReport().metrics.rejected')==0
        assert page.evaluate('wire.inputs')==1
    print('A',a.evaluate('wire'),'B',b.evaluate('wire'),'frozen at',frozen['t'])
    assert a.evaluate('wire.sync===1 && wire.joins===2')
    assert b.evaluate('wire.sync===0 && wire.joins===1')
    assert not errors,errors
    browser.close()
