"""Local QA-004. Run from repo root, with a new RUNNER_OUT for every attempt.
python tests/runner/qa004/pair.py full A 220 flip500
python tests/runner/qa004/pair.py sample B 50 stallB
"""
import asyncio, json, os, sys, time
from pathlib import Path
from playwright.async_api import async_playwright

mode, host, rtt, case = sys.argv[1:]
assert host in ('A','B') and mode in ('full','sample')
assert case in ('stable','flip500','flip600','drop','reverse','noVideo','stallB',
                'stallA','delay','serial','position')
port = int(os.environ['RUNNER_PORT'])
out = Path(os.environ['RUNNER_OUT'])
out.mkdir(parents=True,exist_ok=False)
url = f'http://127.0.0.1:{port}/v3/?mode={mode}&view=light&diag=off'
marks = []

class Link:
    def __init__(self):
        self.ms = int(rtt)
        self.active = set()

    async def connect(self, client, back):
        server, up = await asyncio.open_connection('127.0.0.1',port)
        self.active.add(up)
        async def pipe(src, dst):
            clock = asyncio.get_running_loop()
            due = 0
            try:
                while chunk := await src.read(65536):
                    due = max(due, clock.time()+self.ms/2000)
                    clock.call_at(due, lambda x=chunk: None if dst.is_closing() else dst.write(x))
            except ConnectionError:
                pass
            finally:
                dst.close()
        await asyncio.gather(pipe(client,up),pipe(server,back))
        self.active.discard(up)

init = """
const cfg=CONFIG;
window.framesLog=[]; window.wire=[]; window.hud=[]; window.audit=[];
window.squeakTrace=f=>framesLog.push(f);
window.WebSocket=class extends WebSocket {
 constructor(){
  super(cfg.url);
  this.addEventListener('message',e=>{
    const {token,code,...m}=JSON.parse(e.data);
    wire.push([performance.now(),m]);
    if(m.type==='snap'){window.phase=m.phase;window.baseState=m.state;}
  });
 }
 send(s){
  const m=JSON.parse(s);
  if(['input','baselineAck','planAck'].includes(m.type)){
    const {token,code,...record}=m;
    audit.push(['send',performance.now(),record]);
    if(cfg.test==='delay'&&m.type==='input'&&m.role==='A'&&m.seq===1)
      return setTimeout(()=>{audit.push(['release',performance.now()]);super.send(s)},245);
  }
  super.send(s);
 }
};
if(PerformanceObserver.supportedEntryTypes.includes('longtask'))
 new PerformanceObserver(l=>l.getEntries().forEach(t=>audit.push(['task',t.startTime,t.duration])))
 .observe({type:'longtask',buffered:true});
addEventListener('keydown',e=>audit.push(['key',performance.now(),e.code,e.isTrusted]),true);
document.addEventListener('visibilitychange',()=>audit.push(['visibility',performance.now(),document.visibilityState]));
addEventListener('DOMContentLoaded',()=>{
 let last;
 const loop=()=>{
  const status=['count','life','title','role'].map(id=>document.getElementById(id).textContent);
  if(String(status)!==last)hud.push([performance.now(),...status]);
  last=String(status);requestAnimationFrame(loop);
 };
 loop();
});
"""
schedule = """async ({role,mode,test})=>{
 const {getScript,distanceAt}=await import('./shared/levels/index.mjs');
 const queue=getScript(mode==='full'?'B':'A',{mode}).filter(i=>i.role===role);
 audit.push(['plan',performance.now(),structuredClone(queue),document.visibilityState]);
 if(test==='serial')return queue;
 let stalled=false,last=-Infinity;
 const handle=setInterval(()=>{
  const f=framesLog.at(-1);
  if(!f||phase!=='running'||!queue.length)return;
  const t=f.display.t, n=performance.now();
  if(test==='stall'+role&&!stalled&&t>=(role==='B'?8440:3350)){
   stalled=true;
   while(performance.now()<n+330){}
   audit.push(['stall',n,performance.now(),t]);return;
  }
  const i=queue[0];
  if(test==='position'?baseState.s+baseState.speed*(t-baseState.t)/1000<distanceAt(i.at):t<i.at)return;
  if(n-last<45)return;
  last=n;queue.shift();
  audit.push(['dispatch',n,t,i.seq,i.at]);
  document.body.dispatchEvent(new KeyboardEvent('keydown',
   {code:'Arrow'+i.action[0].toUpperCase()+i.action.slice(1),bubbles:true}));
  if(!queue.length)clearInterval(handle);
 },5);
 return queue;
}"""
async def wait(page, t):
    await page.wait_for_function('t=>framesLog.at(-1)?.display.t>=t || ["lost","won"].includes(phase)',arg=t,timeout=125000)

async def run(pw):
    pages, links, proxies, browsers = {}, {}, [], []
    begin = time.monotonic()
    try:
        for role in 'AB':
            browser = await pw.chromium.launch(executable_path=os.environ['CHROMIUM_BIN'],
                args=['--disable-gpu','--disable-background-timer-throttling'])
            browsers.append(browser)
            links[role]=link=Link()
            proxy=await asyncio.start_server(link.connect,'127.0.0.1',0)
            proxies.append(proxy)
            cfg={'url':'ws://127.0.0.1:%d/v3/ws'%proxy.sockets[0].getsockname()[1],'test':case}
            pages[role]=p=await browser.new_page(viewport={'width':420,'height':640},
                record_video_dir=None if case=='noVideo' else out/role)
            await p.add_init_script(init.replace('CONFIG',json.dumps(cfg)))
        a,b=pages.values()
        h,g=(a,b) if host=='A' else (b,a)
        await h.goto(url)
        await h.click('#create')
        await h.wait_for_function('window.squeakReport()?.info.players===1')
        await g.goto(url+'&room='+await h.inner_text('#number'))
        await h.wait_for_function('squeakReport().info.players===2')
        if host=='B':
            await h.click('#swap')
        plan=[]
        for role,p in pages.items():
            await p.wait_for_function('r=>squeakReport()?.info.role===r',arg=role)
            plan.extend(await p.evaluate(schedule,{'mode':mode,'role':role,'test':case}))
            await p.click('#ready')
        for p in pages.values():
            await p.wait_for_function('window.phase==="running"',timeout=55000)
        marks.append(['running',time.monotonic()-begin])
        if case=='serial':
            for i in sorted(plan,key=lambda k:k['at']):
                p=pages[i['role']]
                await wait(p,i['at'])
                if await p.evaluate("()=>{audit.push(['wake',performance.now(),framesLog.at(-1).display.t]);return squeakReport().info.phase}") in ('won','lost'):
                    break
                await p.keyboard.press('Arrow'+i['action'].capitalize())
        if case.startswith('flip'):
            await wait(a,36350 if case=='flip500' else 72350)
            marks.append(['change',await a.evaluate('framesLog.at(-1).display.t'),time.monotonic()-begin])
            for link in links.values():
                link.ms=int(case[4:])
        if case=='drop':
            await wait(a,27600 if mode=='full' else 3780)
            marks.append(['disconnect',await a.evaluate('framesLog.at(-1).display.t')])
            for w in list(links['B'].active):
                w.close()
        if case=='reverse':
            await wait(a,750)
            for link in links.values():
                link.ms=1000
            for t,key in [(2200,'ArrowLeft'),(2400,'ArrowRight')]:
                await wait(a,t)
                await a.keyboard.press(key)
        if case in ('drop','reverse'):
            for p in pages.values():
                await p.wait_for_function('window.phase==="paused"')
            if case=='reverse':
                links['B'].ms=110
                await asyncio.sleep(4)
                for p in pages.values():
                    assert await p.evaluate('window.phase==="paused"')
                links['A'].ms=110
            for p in pages.values():
                await p.wait_for_function('window.phase==="running"',timeout=55000)
        for p in pages.values():
            await p.wait_for_function('["won","lost"].includes(squeakReport().info.phase)',timeout=130000)
        marks.append(['end',time.monotonic()-begin])
    finally:
        (out/'run.json').write_text(json.dumps([sys.argv[1:],marks]))
        reports=[]
        for role,p in pages.items():
            data=await p.evaluate("""()=>{
              const r=squeakReport();if(!r)return '{}';
              delete r.info.code; delete r.device;
              return JSON.stringify({...r,wire,hud,framesLog,audit,epoch:performance.timeOrigin});
            }""")
            (out/(role+'.json')).write_text(data)
            reports.append(json.loads(data))
            await p.context.close()
        for browser in browsers:
            await browser.close()
        for proxy in proxies:
            proxy.close()
    x,y=reports
    print(x['state'],marks,flush=True)
    assert x['state']==y['state'] and x['events']==y['events']
    assert x['state']['status']=='won' and x['state']['hp']==5
    assert sum(e['type'] in ('won','lost') for e in x['events'])==1
    if mode=='full':
        assert len(x['layout']['modules'])==40 and abs(x['state']['s']-1105)<1e-6
        assert any(e['type']=='extend' and 65000<e['at']<67400 for e in x['events'])
    for role,r in zip('AB',reports):
        count=sum(i.get('status') in ('executed','buffered') and i['role']==role for i in r['inputs'])
        assert count==({'A':38,'B':33} if mode=='full' else {'A':5,'B':3})[role]
        assert r['metrics']['rejected']==(2 if case=='reverse' and role=='A' else 0)
    if mode=='full':
        for t in (37100,73100):
            edge,=[i for i in x['inputs'] if i['role']=='A' and abs(i['at']-t)<200]
            assert edge['action']=='left' and edge['status']=='executed'
            held=[f for f in x['framesLog'] if 175<=f['time']-edge['sentAt']<=2150]
            assert held and held[-1]['time']-held[0]['time']>1850
            assert all(f['predicted']['target']==0 and abs(f['display']['x'])<=.01 for f in held)

async def main():
    async with async_playwright() as pw:
        await run(pw)

asyncio.run(main())
