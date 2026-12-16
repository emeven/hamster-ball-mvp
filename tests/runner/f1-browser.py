"""Two Chromium processes, ordered TCP delays, real keys, paired video and wire clocks."""
import asyncio
import json
import os
from pathlib import Path
from playwright.async_api import async_playwright

port = int(os.getenv('RUNNER_PORT', '2582'))
out = Path(os.environ['RUNNER_OUT'])
url = f'http://127.0.0.1:{port}/v3/?mode=sample&view=light&diag=off'
keys = {'right':'ArrowRight', 'left':'ArrowLeft', 'up':'ArrowUp'}
script = [(3400,'A','right'),(4900,'B','up'),(8300,'A','left'),(8400,'A','left'),
          (8500,'B','up'),(9500,'A','right'),(10700,'A','right'),(10900,'B','up')]


class Link:
    def __init__(self, rtt):
        self.rtt = rtt
        self.writers = set()

    async def connect(self, reader, writer):
        remote, upstream = await asyncio.open_connection('127.0.0.1', port)
        self.writers.add(upstream)
        async def pipe(src, dst):
            loop = asyncio.get_running_loop()
            due = 0
            try:
                while data := await src.read(65536):
                    due = max(due, loop.time()+self.rtt/2000)
                    loop.call_at(due, lambda chunk=data: None if dst.is_closing() else dst.write(chunk))
            except ConnectionError:
                pass
            finally:
                dst.close()
        await asyncio.gather(pipe(reader, upstream), pipe(remote, writer))
        self.writers.discard(upstream)


async def run(browsers, rtt, host, bad, group):
    folder = out / f'{group}-{rtt}-{bad}-{host}'
    folder.mkdir(parents=True)
    pages, links, proxies = {}, {}, []
    try:
        for role, browser in zip('AB', browsers):
            initial = rtt if group == 'stable' or (group == 'high' and role in bad) else 220
            links[role] = link = Link(initial)
            proxy = await asyncio.start_server(link.connect, '127.0.0.1', 0)
            proxies.append(proxy)
            endpoint = 'ws://127.0.0.1:%d/v3/ws' % proxy.sockets[0].getsockname()[1]
            pages[role] = p = await browser.new_page(viewport={'width':420,'height':640},
                                                     record_video_dir=folder/role)
            await p.add_init_script("""
              window.framesLog=[]; window.wire=[]; window.hud=[];
              window.squeakTrace=f=>framesLog.push(f);
              window.WebSocket=class extends WebSocket {
                constructor() {
                  super(%s);
                  this.addEventListener('message',e=>{
                    const {token,code,...m}=JSON.parse(e.data);
                    wire.push([performance.now(),m])
                  })
                }
              };
              addEventListener('DOMContentLoaded',()=>{
                let last;
                function observe(){
                  const status=['count','life','title','role'].map(id=>document.getElementById(id).textContent);
                  if (String(status)!==last) hud.push([performance.now(),...status]);
                  last=String(status); requestAnimationFrame(observe)
                }
                observe()
              })
            """ % json.dumps(endpoint))
        first, second = pages[host], pages['B' if host=='A' else 'A']
        await first.goto(url)
        await first.click('#create')
        await first.wait_for_function('window.squeakReport()?.info.players===1')
        await second.goto(url+'&room='+await first.inner_text('#number'))
        await first.wait_for_function('squeakReport().info.players===2')
        if host == 'B':
            await first.click('#swap')
        for role,p in pages.items():
            await p.wait_for_function('r=>window.squeakReport()?.info.role===r', arg=role)
            await p.click('#ready')
        for p in pages.values():
            await p.wait_for_function('squeakReport().info.phase==="running"')
        a = pages['A']
        await a.wait_for_function('framesLog.at(-1)?.display.t>=750')
        if group != 'stable':
            for role in bad:
                links[role].rtt = rtt
        if group == 'freeze':
            for at, key in [(2200,'ArrowLeft'),(2400,'ArrowRight')]:
                await a.wait_for_function('t=>framesLog.at(-1).display.t>=t', arg=at)
                await a.keyboard.press(key)
            for p in pages.values():
                await p.wait_for_function('squeakReport().info.phase==="paused"')
            frozen = [await p.evaluate('squeakReport().state') for p in pages.values()]
            assert frozen[0]==frozen[1]
            links['A'].rtt = 110
            await asyncio.sleep(4)
            for p in pages.values():
                assert frozen[0]==await p.evaluate('squeakReport().state')
            links['B'].rtt = 110
            for p in pages.values():
                await p.wait_for_function('squeakReport().info.phase==="running"')
        if group == 'frame':
            await a.evaluate('()=>{const end=performance.now()+330; while(performance.now()<end){} }')
        if group == 'reconnect':
            await a.wait_for_function('framesLog.at(-1).display.t>=3400')
            await a.keyboard.press('ArrowRight')
            await a.wait_for_function('framesLog.at(-1).display.t>3780')
            for writer in list(links['B'].writers):
                writer.close()
            for p in pages.values():
                await p.wait_for_function('squeakReport().info.phase==="paused"')
            for p in pages.values():
                await p.wait_for_function('squeakReport().info.phase==="running"')
        for at, role, key in script:
            p = pages[role]
            if group == 'reconnect' and at < 4000:
                continue
            await p.wait_for_function('t=>framesLog.at(-1)?.display.t>=t || ["won","lost"].includes(squeakReport().info.phase)', arg=at)
            if await p.evaluate('squeakReport().info.phase') in ['won','lost']:
                break
            await p.keyboard.press(keys[key])
        for p in pages.values():
            await p.wait_for_function('["won","lost"].includes(squeakReport().info.phase)')
    finally:
        reports = []
        for role,p in pages.items():
            report = await p.evaluate("""()=>{
              const r=squeakReport(); if(!r)return {};
              delete r.info.code; delete r.device;
              return {...r,wire,hud,framesLog,epoch:performance.timeOrigin}
            }""")
            (folder/(role+'.json')).write_text(json.dumps(report,ensure_ascii=False))
            reports.append(report)
            if report:
                print(folder.name,role,report['state']['status'],report['state']['hp'],
                      report['metrics']['waitMs'],report['metrics']['rejected'],flush=True)
        if group == 'freeze' and all(r and r['state']['status']=='won' for r in reports):
            for p in pages.values():
                await p.click('#ready')
            for role,p in pages.items():
                await p.wait_for_function('squeakReport().info.round===2 && squeakReport().info.phase==="running"')
                restart = await p.evaluate('()=>{const r=squeakReport();delete r.info.code;delete r.device;return r}')
                (folder/(role+'-retry.json')).write_text(json.dumps(restart))
                assert restart['metrics']['waitMs']<200 and restart['info']['generation']==0
        for p in pages.values():
            await p.context.close()
        for proxy in proxies:
            proxy.close()
    if os.getenv('BASELINE'):
        assert all(r['state']['status']=='lost' for r in reports)
        assert sum(i.get('reason')=='late' for r in reports for i in r['inputs']) == len(script)
    else:
        assert reports[0]['state']==reports[1]['state']
        for r in reports:
            assert r['state']['status']=='won' and r['state']['hp']==5
            expected = 2 if group=='freeze' and r['info']['role']=='A' else 0
            assert r['metrics']['rejected']==expected and r['metrics']['waitMs']<=400
            assert len([i for i in r['inputs'] if i.get('status')=='executed'])==(5 if r['info']['role']=='A' else 3)
            if group == 'low':
                assert any('弱网' in h[1] for h in r['hud'])
            if group in ['reconnect','freeze']:
                assert any('恢复倒计时' in h[1] for h in r['hud'])
            else:
                assert not any('同步暂停' in h[1] for h in r['hud'])


async def main():
    async with async_playwright() as pw:
        browsers = [await pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),
                    args=['--disable-gpu','--disable-background-timer-throttling']) for _ in 'AB']
        failed = []
        for case in os.getenv('CASES','low-500-AB-A low-600-AB-A').split():
            group, rtt, bad, host = case.split('-')
            try:
                await run(browsers,int(rtt),host,bad,group)
            except Exception as error:
                print(case,repr(error),flush=True)
                failed.append(case)
        for b in browsers:
            await b.close()
        assert not failed, failed


asyncio.run(main())
