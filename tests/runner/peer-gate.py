"""LEG_MS=220 RUNNER_URL=http://127.0.0.1:2568/v3/ python3 tests/runner/peer-gate.py"""
import os
from playwright.sync_api import sync_playwright

url = os.getenv('RUNNER_URL', 'http://127.0.0.1:2568/v3/') + '?mode=full&view=light&diag=off'
leg = int(os.getenv('LEG_MS', '220'))
# Add delay on both WebSocket paths. Only record submitted frames in memory.
init = """
window.framesSeen=[]
window.squeakTrace=f=>framesSeen.push(f)
window.WebSocket=class extends WebSocket {
  send(packet){setTimeout(()=>{if(this.readyState===1)super.send(packet)},%d)}
  set onmessage(handle){super.onmessage=e=>setTimeout(()=>handle(e),%d)}
}
""" % (leg, leg)

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN', '/usr/bin/chromium'),
        args=['--disable-gpu','--no-sandbox','--disable-background-timer-throttling',
              '--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding'])
    a,b = [browser.new_page(viewport={'width':w,'height':h},has_touch=True)
           for w,h in [(900,640),(390,844)]]
    for page in [a,b]:
        page.add_init_script(init)
        page.set_default_timeout(35000)
    a.goto(url)
    a.click('#create')
    a.wait_for_function('squeakReport()?.info.players===1')
    b.goto(url+'&roomId='+a.inner_text('#number'))
    a.wait_for_function('squeakReport()?.info.players===2')
    for page in [a,b]:
        page.click('#ready')
    a.wait_for_function('framesSeen.at(-1)?.predicted.t>=2600',polling=5)
    a.keyboard.press('ArrowRight')
    touch = b.context.new_cdp_session(b)
    b.wait_for_function('framesSeen.at(-1)?.predicted.t>=4890',polling=5)
    for kind,points in [('touchStart',[{'x':170,'y':310}]),('touchMove',[{'x':170,'y':245}]),('touchEnd',[])]:
        touch.send('Input.dispatchTouchEvent',{'type':kind,'touchPoints':points})
    a.wait_for_function('framesSeen.at(-1)?.predicted.t>=6040',polling=5)
    a.keyboard.press('ArrowLeft')
    for page in [a,b]:
        page.wait_for_function('framesSeen.at(-1)?.predicted.t>=7600')
    reports = [p.evaluate("""async ()=>{
      const {getRows,distanceAt}=await import('./shared/levels/index.mjs')
      const r=squeakReport()
      // Compare rendered travel to the unmodified course over 200 ms of
      // live game time, including the jump's arrival and landing.
      const rates=[]
      const sample=framesSeen.map(f=>f.display).filter(f=>f.t>=3800 && f.t<=7400)
      const lag=sample[0].t-sample[0].roadT
      for(let i=0,j=0;i<sample.length;i++){
        const a=sample[i]
        while(j<sample.length && sample[j].t-a.t<200) j++
        if(j===sample.length) break
        const b=sample[j]
        rates.push((b.s-a.s)/(distanceAt(b.t-lag)-distanceAt(a.t-lag)))
      }
      return {gate:getRows()[1],role:r.info.role,metrics:r.metrics,events:r.events,inputs:r.inputs,
        rates:[Math.min(...rates),Math.max(...rates)],
        frames:framesSeen.map(f=>f.display),hp:r.state.hp,x:r.state.x}
    }""") for p in [a,b]]
    browser.close()

host,guest = reports
print('local edges', [(e['role'],e['action'],round(e['at']),e.get('status'),e.get('reason'))
                      for r in reports for e in r['inputs'] if 'sentAt' in e],
      'hits', [e for e in host['events'] if e['type']=='hit'])
gate = host['gate']
assert [r['role'] for r in reports]==['A','B']
assert host['events']==guest['events']
assert [e['target'] for e in host['events'] if e['type']=='steer']==[1,0]
assert len([e for e in host['events'] if e['type']=='jump'])==1
for report in reports:
    frames=report['frames']
    crossing=[f for f in frames if gate['start']-.375<=f['s']<=gate['end']+.375]
    turns=[[f['x'] for f in frames if lo<f['t']<hi and 0<f['x']<1.25]
           for lo,hi in [(2500,3900),(6000,7500)]]
    print(report['role'], 'RTT',round(report['metrics']['rtt']), 'wait',report['metrics']['waitMs'],
          "first contact",round(crossing[0]["t"]-gate["at"]) if crossing else None, "clearance samples",
          [round(f['y'],2) for f in crossing],'turn frames',list(map(len,turns)),
          'local ms',round(report['metrics']['localP95']), 'road speed range',report['rates'])
    assert (report['hp'],report['x'],report['metrics']['rejected'])==(5,0,0), (
        report['hp'],report['x'],report['metrics']['rejected'])
    assert all(f['hp']==5 and f['hitAt']<0 for f in frames)
    assert all(.99<=ratio<=1.01 for ratio in report["rates"])
    assert crossing and all(f['y']>.55 for f in crossing)
    for i,xs in enumerate(turns):
        assert len(xs)>=3 and xs==sorted(xs,reverse=bool(i))
