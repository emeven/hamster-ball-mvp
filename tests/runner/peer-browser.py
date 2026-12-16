"""Both directions on two Chromium pages. No diagnostic uploads."""
import os
from playwright.sync_api import sync_playwright

base = os.getenv('RUNNER_URL', 'http://127.0.0.1:2568/v3/')
url = base + '?view=light&mode=drill&diag=off'
delay = int(os.getenv('LEG_MS', '240'))
hold = int(os.getenv('HOLD_MS', '1250'))

# Delay all game connections. Only the primary receives the additional
# queue. Preserve message order and record wall times in the same browser.
init = """
window.draws=[]; window.squeakTrace=f=>draws.push(f)
window.hold=0; window.copies=[]; window.leg=%d
window.WebSocket=class extends WebSocket{
  send(data){
    const msg=JSON.parse(data)
    if(msg.type==='join')this.primary=true
    if(msg.type==='relay')window.feed=this
    setTimeout(()=>{if(this.readyState===1)super.send(data)},leg)
  }
  set onmessage(handler){
    const pending=[]
    const flush=()=>{
      while(pending.length && pending[0].at<=performance.now()){
        const {e,m}=pending.shift()
        if(m.type==='input')copies.push([m.role,m.seq,!!this.primary,performance.timeOrigin+performance.now()])
        handler(e)
      }
      if(pending.length)setTimeout(flush,Math.max(0,pending[0].at-performance.now()))
    }
    super.onmessage=e=>{
      const m=JSON.parse(e.data)
      const delay=this.primary ? Math.max(leg,hold-performance.now()) : leg
      pending.push({e,m,at:performance.now()+delay})
      if(pending.length===1)setTimeout(flush,delay)
    }
  }
}
""" % delay

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),
        args=['--disable-gpu','--no-sandbox','--disable-background-timer-throttling',
              '--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding'])
    a,b=[browser.new_page(viewport={'width':w,'height':h},has_touch=True)
         for w,h in [(900,640),(390,844)]]
    for p in [a,b]:
        p.add_init_script(init)
        p.set_default_timeout(45000)
    a.goto(url)
    a.click('#create')
    a.wait_for_function('squeakReport()?.info.players===1')
    b.goto(url+'&roomId='+a.inner_text('#number'))
    a.wait_for_function('squeakReport()?.info.players===2')
    for p in [a,b]:
        p.click('#ready')
    for p in [a,b]:
        p.wait_for_function('squeakReport().info.phase==="running"')
    a.wait_for_timeout(1800)
    for src,dst,key in [(a,b,'ArrowRight'),(b,a,'ArrowUp'),(a,b,'ArrowLeft')]:
        dst.evaluate('ms=>hold=performance.now()+ms',hold)
        if key=='ArrowUp':
            touch=src.context.new_cdp_session(src)
            for kind,points in [('touchStart',[{'x':170,'y':310}]),('touchMove',[{'x':170,'y':245}]),('touchEnd',[])]:
                touch.send('Input.dispatchTouchEvent',{'type':kind,'touchPoints':points})
        else:
            src.keyboard.press(key)
        src.wait_for_timeout(1750)
    # Losing the secondary transport must not pause play or drop the next turn.
    b.evaluate('window.feed?.close()')
    b.wait_for_timeout(500)
    a.keyboard.press('ArrowRight')
    a.wait_for_timeout(1700)
    reports=[p.evaluate("""()=>{const r=squeakReport();return {origin:performance.timeOrigin,
        edges:r.inputs,metrics:r.metrics,events:r.events,x:r.state.x,phase:r.info.phase,copies,
        frames:draws.map(f=>[f.submittedAt,f.display.x,f.display.y])}}""") for p in [a,b]]
    browser.close()

for r in reports:
    print(r['phase'],r['metrics']['waitMs'],[e['type'] for e in r['events']],
          [(e['role'],e['seq'],e.get('path',e.get('status'))) for e in r['edges']])
assert reports[0]['events']==reports[1]['events']
assert [e['target'] for e in reports[0]['events'] if e['type']=='steer']==[1,0,1]
for src,dst in [reports,reports[::-1]]:
    assert src['phase']=='running' and src['x']==1.25 and src['metrics']['rejected']==0
    assert len(src['edges'])==4
    for e in [i for i in src['edges'] if 'sentAt' in i]:
        assert e['status']=='executed'
        seq=e['seq']
        peer,=[i for i in dst['edges'] if i['role']==e['role'] and i['seq']==seq]
        start=src['origin']+e['sentAt']
        first=next((dst['origin']+t-start for t,x,y in dst['frames']
                    if dst['origin']+t>=start and
                    (y>0 if e['role']=='B' else x<1.25 if seq==2 else x>0)),None)
        primary,=[at-start for role,n,main,at in dst['copies'] if main and role==e['role'] and n==seq]
        print(e['role'],seq,'path',peer.get('path'),'first visible',round(first) if first else None,
              'primary arrival',round(primary),'ms',flush=True)
        assert first is not None
        if seq==3:
            assert peer['path']=='primary'
        else:
            assert peer['path']=='relay' and first<primary-200
