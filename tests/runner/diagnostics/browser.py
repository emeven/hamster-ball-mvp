"""Local runner only. Induce one late A2 at transport, keep game code intact."""
import json
import os
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(os.environ.get('RUNNER_OUT') or tempfile.mkdtemp())
root.mkdir(parents=True, exist_ok=True)
url = 'http://127.0.0.1:'+os.environ.get('RUNNER_PORT','2568')+'/v3/?mode=drill&view=light'
args = ['--no-sandbox','--disable-gpu','--disable-gpu-compositing','--disable-background-timer-throttling',
        '--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']

def browser(pw):
    return pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),args=args)

def pair(b, mode='30', inject=False, route='drill', script=None):
    link = url.replace('mode=drill','mode='+route)
    a = b.new_page(viewport={'width':800,'height':540})
    mobile = b.new_page(viewport={'width':390,'height':844},has_touch=True,is_mobile=True)
    for page in [a,mobile]:
        page.on('pageerror',lambda e:print('page error',e))
        page.on('console',lambda m:print(m.text) if m.type=='error' else None)
        page.add_init_script("""window.framesSeen=[]; window.squeakTrace=f=>framesSeen.push(f);
          window.WebSocket=class extends WebSocket {
            constructor(...args){super(...args); window.gameSocket=this}
            send(s){const m=JSON.parse(s)
              if(window.late && m.type==='input' && m.role==='A' && m.seq===window.late)
                return setTimeout(()=>super.send(s),245)
              super.send(s)
            }
          }""")
    if script:
        script(a)
    a.goto(link+'&diag='+mode)
    a.click('#create')
    a.wait_for_function('squeakReport()?.info.players===1')
    mobile.goto(link+'&diag='+mode+'&room='+a.inner_text('#number'))
    a.wait_for_function('squeakReport().info.players===2')
    if inject:
        a.evaluate('window.late=2')
    return a,mobile

def start(a,b):
    for page in [a,b]:
        page.click('#ready')
    for page in [a,b]:
        page.wait_for_function("squeakReport()?.info.phase==='running'")

def export(page, selector, name):
    with page.expect_download() as response:
        page.locator(selector).first.click()
    item = response.value
    assert item.suggested_filename.startswith('SqueakOut_BUG_')
    path = root/name
    item.save_as(path)
    print(path,path.stat().st_size,flush=True)
    return json.loads(path.read_text())

def wait_complete(page,n):
    page.wait_for_function("""n=>[...document.querySelectorAll('#incidents>div')]
       .filter(d=>d.firstChild.textContent.includes('本机 3/3')).length>=n""",arg=n,timeout=16000)

def run(pw):
    b = browser(pw)
    a,m = pair(b,inject=True)
    start(a,m)
    for p in [a,m]:
        assert p.locator('#stats').is_hidden()
        assert p.locator('#sound + #mark').is_visible()
        assert p.evaluate('''()=>{
          const rect=id=>document.getElementById(id).getBoundingClientRect()
          const [sound,mark,net]=['sound','mark','net'].map(rect)
          const status=document.querySelector('.status').getBoundingClientRect()
          return sound.right<=mark.left && mark.right<=net.left && net.right<=innerWidth &&
            (status.right<=sound.left || status.top>=mark.bottom)
        }''')
    assert a.evaluate('''()=>window.dispatchEvent(new KeyboardEvent('keydown',
        {key:'F8',code:'F8',cancelable:true,bubbles:true}))''')
    a.keyboard.press('ArrowRight')
    a.wait_for_timeout(450)
    m.keyboard.press('ArrowUp')
    a.keyboard.press('ArrowLeft')
    a.wait_for_timeout(525)
    a.click('#mark')
    m.keyboard.press('ArrowDown')
    a.wait_for_timeout(600)
    m.tap('#mark')
    for p in [a,m]:
        p.click('#net')
        print(p.locator('#incidents>div>div').all_text_contents(),flush=True)
    wait_complete(a,3)
    wait_complete(m,3)
    a.locator('#incidents input').first.fill('换道复测')
    a.locator('#incidents select').first.select_option(label='换道异常')
    all_items = export(a,'#exportAll','all.json')
    assert sorted(x['incident']['role'] for x in all_items if x['incident']['manual'])==['A','B']
    assert any(x['incident']['note']=='换道复测' for x in all_items)
    incident = next(x for x in all_items if not x['incident']['manual'] and x['incident']['role']=='A')
    print(incident['summary'],flush=True)
    assert incident['summary']['reason']=='late'
    assert any(r['kind']=='CORRECTION' and r['after']['target']==1 and r['before']['target']==0
               for r in incident['clientA']['rows'])
    for src in ['clientA','clientB','server']:
        assert incident[src]['mark']['incidentId']==incident['incident']['incidentId']
    assert any(r['kind']=='ACTION_FRAME' for r in incident['clientA']['rows'])
    assert any(r['kind']=='COMPARE' for r in incident['clientA']['rows'])
    for name in ["clientA","clientB"]:
        assert not incident[name]["coverage"].get("observerError")
        assert any(r["kind"]=="FRAME" and r["projection"]["ballX"]>0 for r in incident[name]["rows"])
    assert not any(s in json.dumps(incident) for s in ['"token"', '"code"', '127.0.0.1','?room=','"key"'])
    sample=export(m,'#incidents>div:has-text("自动") button','sample.json')
    assert sample['incident']['incidentId']==incident['incident']['incidentId']
    a.evaluate('gameSocket.close()')
    a.wait_for_function("squeakReport().info.phase==='paused'")
    a.click('#mark')
    a.wait_for_timeout(1000)
    partial = export(a,'#incidents>div button','partial.json')
    assert partial['clientA'] and partial['missingData'] and not partial['server']
    a.wait_for_function("squeakReport().info.phase==='running'")
    a.wait_for_function("squeakReport().info.phase==='won'",timeout=24000)
    for page in [a,m]:
        page.click('#net')
    a.click('#swap')
    a.wait_for_function("squeakReport().info.role==='B'")
    start(a,m)
    m.tap('#mark')
    touch = m.context.new_cdp_session(m)
    for event,points in [('touchStart',[{'x':150,'y':450}]),('touchMove',[{'x':230,'y':450}]),('touchEnd',[])]:
        touch.send('Input.dispatchTouchEvent',{'type':event,'touchPoints':points})
    m.click('#net')
    m.wait_for_function("document.querySelector('#incidents>div').innerText.includes('本机 3/3')")
    swap = export(m,'#incidents>div button','swap.json')
    assert swap['incident']['round']==2 and swap['clientA']['meta']['placement']=='joiner'
    assert any(r['kind']=='INPUT' and r['source']=='touch' for r in swap['clientA']['rows'])
    m.goto(url)
    m.click('#net')
    m.wait_for_selector('#incidents>div')
    count = m.locator('#incidents>div').count()
    m.locator('#incidents>div button').nth(1).click()
    m.wait_for_function("n=>document.querySelectorAll('#incidents>div').length===n-1",arg=count)
    b.close()

if __name__=='__main__':
    with sync_playwright() as pw:
        run(pw)
