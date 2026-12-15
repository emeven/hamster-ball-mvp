"""Two Chromium contexts on the full B route. Check both right-to-center turns."""
import json
import os
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright

port = os.getenv('RUNNER_PORT', '2568')
url = os.getenv('RUNNER_URL', f'http://127.0.0.1:{port}/v3/') + '?view=light&mode=full'
swap = os.getenv('SWAP') == '1'
turns = [37100, 73100]

with sync_playwright() as pw:
    browser = pw.chromium.launch(
        executable_path=os.getenv('CHROMIUM_BIN', '/usr/bin/chromium'),
        args=['--disable-gpu', '--disable-gpu-compositing', '--no-sandbox',
              '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
              '--disable-background-timer-throttling'])
    host, guest = [browser.new_page(viewport={'width': 800, 'height': 540}) for _ in range(2)]
    for page in [host, guest]:
        page.add_init_script('window.draws=[]; window.squeakTrace=f=>draws.push(f)')
    a, b = (guest, host) if swap else (host, guest)
    # By default exercise the local proxy. An explicit URL tests the real service.
    proxy = None
    if 'RUNNER_URL' not in os.environ:
        proxy = subprocess.Popen(
            ['node', Path(__file__).with_name('link.mjs'), port, os.getenv('RTT', '240'), '0.2', '1'],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        endpoint = proxy.stdout.readline().strip()
        assert endpoint.startswith('ws://127.0.0.1:')
        a.add_init_script('window.WebSocket=class extends WebSocket {constructor(){super('
                          + json.dumps(endpoint) + ')}}')
    host.goto(url)
    host.click('#create')
    host.wait_for_function('window.squeakReport()?.info.players===1')
    guest.goto(url+'&room='+host.inner_text('#number'))
    host.wait_for_function('squeakReport().info.players===2')
    if swap:
        host.click('#swap')
    for page, role in [(a, 'A'), (b, 'B')]:
        page.wait_for_function('role=>squeakReport()?.info.role===role', arg=role)
        page.click('#ready')
    for page in [a, b]:
        page.evaluate("""async turns => {
          const {getScript} = await import('./shared/levels/index.mjs')
          const role = squeakReport().info.role
          const script = getScript('B').filter(i=>i.role===role && !(role==='A' && turns.includes(i.at)))
          const timer = setInterval(()=>{
            const t=draws.at(-1)?.predicted.t
            while(script.length && script[0].at<=t) {
              const key=script.shift().action
              document.body.dispatchEvent(new KeyboardEvent('keydown',
                {code:'Arrow'+key[0].toUpperCase()+key.slice(1),bubbles:true}))
            }
            if(!script.length) clearInterval(timer)
          },5)
        }""", turns)
    for t in turns:
        if proxy and t == 73100:
            a.wait_for_function('draws.at(-1)?.predicted.t>=72350', timeout=45000, polling=10)
            proxy.stdin.write('flip\n')
            proxy.stdin.flush()
        a.wait_for_function('t=>draws.at(-1)?.predicted.t>=t', arg=t, timeout=50000, polling=5)
        a.keyboard.press('ArrowLeft')
    for page in [a, b]:
        page.wait_for_function("['won','lost'].includes(squeakReport().info.phase)", timeout=40000)
    reports = [page.evaluate('({...squeakReport(),frames:draws})') for page in [a, b]]
    browser.close()
    if proxy:
        proxy.stdin.close()
        proxy.wait(timeout=5)

if os.getenv('RUNNER_LOG'):
    with Path(os.environ['RUNNER_LOG']).open('x') as log:
        json.dump(reports, log)
local, peer = reports
for t in turns:
    edge, = [i for i in local['inputs'] if i['role']=='A' and abs(i['at']-t)<200]
    frames = local['frames']
    before = next(f for f in reversed(frames) if f['time']<edge['sentAt'])
    held = [f for f in frames if 175 <= f['time']-edge['sentAt'] <= 2150]
    print(t, edge['seq'], edge['action'], edge['status'], len(held), local['metrics'])
    assert before['display']['x']==1.25 and edge['action']=='left'
    assert edge['status']=='executed' and 'sealedTick' in edge
    assert held and held[-1]['time']-held[0]['time']>1850
    assert all(f['predicted']['target']==0 and abs(f['display']['x'])<=.01 for f in held)
    for report in reports:
        steer, = [e for e in report['events'] if e['type']=='steer' and abs(e['at']-t)<200]
        assert steer['target']==0
assert local['events']==peer['events'] and local['state']==peer['state']
assert local['state']['status']=='won' and local['state']['hp']==5
assert all(r['metrics']['rejected']==0 for r in reports)
