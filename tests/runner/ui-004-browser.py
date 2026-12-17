"""Real Web Audio and sockets on /v3/. Set RUNNER_LOOPS=1 for 96 s seam test."""
import os
from playwright.sync_api import sync_playwright

base = os.getenv('RUNNER_URL', 'http://127.0.0.1:2568/v3/')
errors = []
# Observe actual decoded FLAC sources and natural/stopped ends. Never stub audio.
probe = """
window.nodes=[]; window.decoded=0;
const keys=new WeakMap();
const read=Response.prototype.arrayBuffer;
Response.prototype.arrayBuffer=async function(...args){
  const bytes=await read.apply(this,args);
  keys.set(bytes,this.url.split('/').pop().split('.')[0]);
  return bytes;
};
const decode=AudioContext.prototype.decodeAudioData;
AudioContext.prototype.decodeAudioData=async function(bytes,...args){
  window.context=this;
  const name=keys.get(bytes);
  const buffer=await decode.call(this,bytes,...args);
  keys.set(buffer,name);
  decoded++;
  return buffer;
};
const start=AudioBufferSourceNode.prototype.start;
AudioBufferSourceNode.prototype.start=function(when,offset,...args){
  if(keys.has(this.buffer)){
    const record={key:keys.get(this.buffer),loop:this.loop,duration:this.buffer.duration,when,offset,ended:false};
    this.addEventListener('ended',()=>record.ended=true);
    nodes.push(record);
  }
  return start.call(this,when,offset,...args);
};
window.playing=()=>nodes.filter(n=>n.loop&&!n.ended);
window.WebSocket=class extends WebSocket {
  constructor(url,...args){super(url,...args); if(url.endsWith('/v3/ws')) window.gameSocket=this;}
};
"""

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),
        args=['--no-sandbox','--disable-webgl','--disable-renderer-backgrounding',
              '--disable-background-timer-throttling','--disable-backgrounding-occluded-windows',
              '--autoplay-policy=user-gesture-required'])

    def page(mobile=False):
        p=browser.new_page(viewport={'width':320,'height':568} if mobile else {'width':1440,'height':810},
                           has_touch=mobile,is_mobile=mobile)
        p.set_default_timeout(20000)
        p.on('pageerror',lambda e:errors.append(str(e)))
        p.add_init_script(probe)
        return p

    a,b=page(),page(True)
    a.goto(base)
    a.click('#create')
    a.wait_for_selector('#number:visible')
    b.goto(base+'?roomId='+a.inner_text('#number'))
    b.wait_for_selector('#ready:enabled')
    assert b.evaluate('decoded===0')
    b.tap('#ready')
    a.click('#ready')
    for p in [a,b]:
        p.wait_for_function('decoded===21 && playing().length===3')
        assert p.evaluate('playing().every(n=>n.duration===24 && n.when===nodes[0].when)')
        assert p.evaluate("""()=>{
          const rect=id=>document.querySelector(id).getBoundingClientRect();
          return rect('#board').right<rect('.tools').left &&
            [...document.querySelectorAll('.tools button')].every(el=>el.offsetWidth>=44 && el.offsetHeight>=44)
        }""")
    print('PASS touch unlock, 21 decodes, one shared start, toolbar')
    b.tap('#sound')
    b.wait_for_function('playing().length===0')
    b.tap('#sound')
    b.wait_for_function('playing().length===3')
    b.context.set_offline(True)
    b.evaluate('gameSocket.close()')
    for p in [a,b]:
        p.wait_for_function("squeakReport().info.phase==='paused' && !playing().length")
    frozen=a.evaluate('squeakReport().state.t')
    assert frozen>0
    b.context.set_offline(False)
    for p in [a,b]:
        p.wait_for_function("squeakReport().info.phase==='running' && playing().length===3")
        assert p.evaluate("""t=>playing().every(n=>n.offset>=t/1000-.01 &&
          n.offset<t/1000+.5 && n.when===playing()[0].when)""",frozen)
    print('PASS mute and resume without overlapping stems at',frozen)
    a.click('#exitRun')
    a.click('#confirmExit')
    b.wait_for_function("squeakReport().info.phase==='waiting' && !playing().length")
    assert b.is_visible('#invite') and not b.is_visible('#hud')
    print('PASS peer leave releases audio and HUD')
    a.close()
    b.close()

    p=page(True)
    p.goto(base)
    p.tap('#solo')
    p.wait_for_function('playing().length===3')
    p.wait_for_function("nodes.some(n=>n.key.startsWith('seed-'))")
    p.wait_for_function("squeakReport().info.phase==='lost' && playing().length===0")
    assert p.evaluate("nodes.some(n=>n.key==='hit') && nodes.some(n=>n.key==='cart-roll')")
    p.tap('#ready')
    p.wait_for_function("squeakReport().info.round===2 && playing().length===3")
    assert p.evaluate("playing().every(n=>n.offset<.25) && document.querySelector('#score').innerText==='0'")
    print('PASS seeds, impact, cart, loss and clean retry')
    p.close()

    if os.getenv('RUNNER_LOOPS')=='1':
        p=page(True)
        p.goto(base)
        p.wait_for_selector('#solo:enabled')
        p.tap('#sound')
        p.tap('#sound')
        p.wait_for_function("decoded===21 && context.state==='running'")
        p.evaluate("""async()=>{
          window.music=await import('./audio.mjs');
          music.mix({t:0,rewards:{}},{sounds:[],age:10000,ratio:1});
        }""")
        for n in range(1,5):
            p.wait_for_function(f'context.currentTime>nodes[0].when+{n*24}+.05',timeout=35000)
            assert p.evaluate("""nodes.length===3 && playing().length===3 &&
              playing().every(n=>n.duration===24 && n.when===nodes[0].when && n.offset===0)""")
            print('PASS continuous loop',n)
        p.evaluate('music.silence()')
        p.wait_for_function('!playing().length')
    browser.close()
    assert not errors,errors
