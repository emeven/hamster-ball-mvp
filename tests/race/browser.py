"""Run against a local server. Set GRAPHICS=auto for adaptive play or 3d to keep WebGL."""
from playwright.sync_api import sync_playwright
import os
base=os.environ.get('RACE_URL','http://127.0.0.1:2568/race/')
live=base.startswith('https')
mode=os.environ.get('GRAPHICS','light')
with sync_playwright() as pl:
 args=['--no-sandbox','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']
 opts={'proxy':{'server':os.environ['HTTPS_PROXY']}} if live and os.environ.get('HTTPS_PROXY') else {}
 b=pl.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),args=args,**opts)
 pages=[];errors=[]
 for i in range(2):
  p=b.new_page(viewport={'width':800,'height':500} if i==0 else {'width':390,'height':844},is_mobile=bool(i),has_touch=bool(i),ignore_https_errors=True)
  p.on('pageerror',lambda e:errors.append(e.stack[:330]))
  p.on('console',lambda m:print(m.type,m.text[:130]) if m.type in ('error','warning') else None)
  p.set_default_timeout(60000)
  p.add_init_script("""window.raceLog=[];window.outgoing=[];
  const write=WebSocket.prototype.send;
  WebSocket.prototype.send=function(data){
    if(this!==window.channel){
     window.channel=this;
     this.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.world) raceLog.push(m);});
    }
    const msg=JSON.parse(data); if(msg.type==='input') outgoing.push(msg);
    write.call(this,data);
  }""")
  pages.append(p)
 a,c=pages
 def progress(s):print(s,errors)
 try:
  if not live:
   # Hold the shared pickups dependency after HTML paints.
   a.add_init_script("""const read=Response.prototype.json;
     Response.prototype.json=async function(...args){
       if(this.url.endsWith('/pickups.json'))await new Promise(r=>window.releaseCourse=r);
       return read.apply(this,args);
     }""")
   a.goto(base+'?view='+mode)
   a.wait_for_function('!!window.releaseCourse')
   assert a.is_disabled('#create') and a.is_disabled('#openJoin')
   a.evaluate('releaseCourse()')
  else:
   a.goto(base+'?view='+mode)
  a.click('#create')
  a.wait_for_selector('#number:visible')
  c.goto(base+'?roomId='+a.inner_text('#number')+'&view='+mode)
  for p in pages:
   p.wait_for_selector('#ready:visible')
   if mode in ('3d','auto'):p.wait_for_selector('#game[data-level=r3][data-art="10"][data-cast="2"]')
  progress('two seats')
  c.tap('#ready');a.click('#ready')
  for p in pages:p.wait_for_selector('body[data-screen="running"]',state='attached')
  if mode=='light' and not live:
   # Queue received states behind a busy frame immediately before a key
   # edge. The current clock must win over the 580 ms visual horizon.
   a.evaluate("""()=>{
    const end=performance.now()+1450;
    while(performance.now()<end){}
    document.body.dispatchEvent(new KeyboardEvent('keydown',{code:'ArrowRight',bubbles:true}));
   }""")
  else:
   a.keyboard.press('ArrowRight')
  touch=c.context.new_cdp_session(c);touch.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':150,'y':600}]})
  touch.send('Input.dispatchTouchEvent',{'type':'touchMove','touchPoints':[{'x':150,'y':520}]});touch.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]})
  a.wait_for_timeout(700)
  for i,p in enumerate(pages):
   print('input',p.evaluate("outgoing.map(e=>e.action)"),p.evaluate("raceLog.at(-1)?.world.players.map(p=>[p[0][2],p[0][6],p[0][23]])"))
   assert p.evaluate('outgoing[0].action')==('right' if i==0 else 'up')
   p.wait_for_function('raceLog.some(m=>m.world.players.every(v=>v[0][23]>0))')
  for p in pages:
   tier=p.get_attribute('#game','data-quality')
   print('render tier',tier)
   if mode=='3d':assert tier in ('full','compact')
   if mode=='light':assert tier=='economy'
   if tier=='economy' and mode=='auto':
    assert p.locator('canvas.economy').count()==1
  if not live:
   c.evaluate("channel.close()")
   a.wait_for_function("raceLog.some(m=>m.phase==='paused')")
   a.wait_for_function("raceLog.at(-1).phase==='running'")
   progress('resumed')
  for p in pages:
   p.wait_for_selector('#verdict:visible')
   print('result',p.inner_text('#verdict'),p.inner_text('#reason'))
  assert a.evaluate("raceLog.at(-1).world.result")==c.evaluate("raceLog.at(-1).world.result")
  a.click('#retry');c.tap('#retry')
  for p in pages:
   p.wait_for_selector('body[data-screen=running]',state='attached')
   assert p.evaluate("raceLog.some(m=>m.round===2 && m.world.players.every(p=>p[0][16]===5 && p[1][2]===0))")
  a.click('#exitRun');a.click('#confirmExit')
  c.wait_for_selector('#invite:visible')
  progress('retry and peer exit')
 finally:
  print('errors',errors[:3])
  b.close()
 assert not errors
