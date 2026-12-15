"""Run pnpm runner first. Two independent Chromium contexts, keyboard + touch."""
import json
import math
import os
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright

out = Path(os.getenv('RUNNER_OUT', '/tmp/drill-browser'))
out.mkdir(exist_ok=True, parents=True)
port = os.getenv('RUNNER_PORT', '2568')
url = f'http://127.0.0.1:{port}/v3/?view=light&mode=drill'
proxy_script = Path(__file__).with_name('link.mjs')


def play(browser, rtt, host_a):
    name = f"{rtt}-{'hostA' if host_a else 'guestA'}"
    proxy = subprocess.Popen(['node', proxy_script, port, str(rtt), '0.8' if host_a else '0.2'],
                             stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    host, guest = [browser.new_page(viewport={'width': 360, 'height': 540}, has_touch=True)
                   for _ in range(2)]
    a, b = (host, guest) if host_a else (guest, host)
    try:
        # Change only the WS destination. TCP and all game handlers remain real.
        endpoint = proxy.stdout.readline().strip()
        assert endpoint.startswith('ws://127.0.0.1:')
        for p in (a, b):
            p.add_init_script("""window.draws = []; window.squeakTrace = f=>draws.push(f);
              window.WebSocket = class extends WebSocket {
                constructor() {super(%s)}
              }""" % json.dumps(endpoint))
        host.goto(url)
        host.click('#create')
        host.wait_for_function('window.squeakReport()?.info.players===1')
        guest.goto(url+'&room='+host.inner_text('#number'))
        host.wait_for_function('window.squeakReport().info.players===2')
        if not host_a:
            host.click('#swap')
        for page, role in [(a, 'A'), (b, 'B')]:
            page.wait_for_function("r=>window.squeakReport()?.info.role===r", arg=role)
            page.click('#ready')
        for page in (a, b):
            page.wait_for_function("window.squeakReport().info.phase==='running'")
        touch = a.context.new_cdp_session(a)
        for i in range(8):
            right = (i % 4 in (1, 2)) == host_a
            if i % 2:
                for kind, points in [('touchStart', [{'x': 180, 'y': 270}]),
                                     ('touchMove', [{'x': 240 if right else 120, 'y': 270}]),
                                     ('touchEnd', [])]:
                    touch.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': points})
            else:
                a.keyboard.press('ArrowRight' if right else 'ArrowLeft')
            if i % 3 == 0:
                b.keyboard.press('ArrowUp')
            elif i % 3 == 1:
                b.keyboard.press('ArrowDown')
            a.wait_for_timeout(400)
        a.wait_for_timeout(600)
        reports = [page.evaluate('({...squeakReport(),frames:draws})') for page in (a, b)]
        with (out/(name+'.json')).open('x') as f:
            json.dump(reports, f)
        assert reports[0]['events'] == reports[1]['events']
        assert sum(e['type']=='steer' for e in reports[0]['events']) == 8
        for report in reports:
            role, frames = report['info']['role'], report['frames']
            local = [i for i in report['inputs'] if i['role']==role]
            assert len(local) == (8 if role=='A' else 6)
            assert report['metrics']['rejected']==0 and report['state']['x']==0
            delays = []
            for edge in local:
                assert edge['status']=='executed' and 'sealedAt' in edge
                # Require a drawn displacement, including the transition to fast fall.
                future = [f for f in frames if f['time']>=edge['sentAt']]
                if role=='A':
                    before = next(f['display']['x'] for f in reversed(frames) if f['time']<edge['sentAt'])
                    sign = 1 if edge['action']=='right' else -1
                    action = next(f for f in future if (f['display']['x']-before)*sign>0.00001)
                    target = round(before/1.25)+sign
                    hold = [f for f in future if 180<=f['time']-edge['sentAt']<=350]
                    assert hold and all(abs(f['display']['x']-target*1.25)<=.01 for f in hold)
                    assert all(f['predicted']['target']==target for f in future
                               if f['time']-edge['sentAt']<350)
                else:
                    pose = 'jump' if edge['action']=='up' else 'drop'
                    action = next(f for f in future if f['display']['pose']==pose and f['display']['y']>0)
                delays.append(action['submittedAt']-edge['sentAt'])
            p95 = sorted(delays)[math.ceil(.95*len(delays))-1]
            print(name, role, len(delays), 'P95', round(p95, 2), 'RTT', round(report['metrics']['rtt'], 1),
                  'wait', round(report['metrics']['waitMs'], 1), flush=True)
            if rtt<=120:
                assert p95<=50
    finally:
        host.close()
        guest.close()
        proxy.stdin.close()
        proxy.wait(timeout=5)


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN', '/usr/bin/chromium'),
        args=['--disable-gpu', '--disable-gpu-compositing', '--no-sandbox',
              '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
              '--disable-background-timer-throttling'])
    for delay in os.getenv('RTT', '50,120,150,200,250,300').split(','):
        for as_host in (True, False):
            play(browser, int(delay), as_host)
    browser.close()
