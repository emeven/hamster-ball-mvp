"""Real local race UI. Set RACE_URL for the deployed page and GRAPHICS for the renderer."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

base=os.getenv('RACE_URL','http://127.0.0.1:2568/race/')
mode=os.getenv('GRAPHICS','light')
mobile=mode!='light'
out=Path(os.getenv('RUNNER_OUT','/tmp/race-solo'))
out.mkdir(parents=True,exist_ok=True)
proxy=os.getenv('HTTPS_PROXY') if base.startswith('https') else None
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),
        proxy={'server':proxy} if proxy else None,
        args=['--no-sandbox','--disable-background-timer-throttling','--disable-renderer-backgrounding',
              '--disable-backgrounding-occluded-windows','--use-gl=angle','--use-angle=swiftshader',
              '--enable-unsafe-swiftshader'])
    p=b.new_page(viewport={'width':390,'height':844} if mobile else {'width':1280,'height':720},
                 is_mobile=mobile,has_touch=mobile,ignore_https_errors=bool(proxy))
    errors=[];sockets=[]
    p.on('pageerror',lambda e:errors.append(e.stack[:320]))
    p.on('websocket',lambda ws:sockets.append(ws.url))
    p.set_default_timeout(90000 if proxy else 35000)
    def shot(name):
        p.screenshot(path=out/(mode+'-'+name+'.png'))
    def screen(phase):
        p.wait_for_selector('body[data-screen='+phase+']',state='attached')
    click=p.tap if mobile else p.click
    try:
        p.goto(base+'?view='+mode)
        p.wait_for_selector('#solo:enabled')
        p.wait_for_function("!document.querySelector('h1').getAnimations().length")
        shot('home')
        click('#solo')
        screen('countdown')
        p.wait_for_selector('#count:visible')
        assert not p.is_visible('#rival') and not p.is_visible('#net')
        assert not p.is_visible('#room') and 'roomId' not in p.url
        screen('running')
        p.wait_for_function("Number(document.querySelector('#seeds').textContent)>0")
        assert p.inner_text('#pace') and not p.is_visible('#danger')
        if mode=='3d':
            p.wait_for_selector('#game[data-level=r3][data-art="10"][data-cast="2"]')
        shot('play')
        if mobile:
            touch=p.context.new_cdp_session(p)
            for kind,pts in [('touchStart',[{'x':145,'y':560}]),('touchMove',[{'x':145,'y':465}]),('touchEnd',[])]:
                touch.send('Input.dispatchTouchEvent',{'type':kind,'touchPoints':pts})
        else:
            p.keyboard.press('ArrowUp')
        p.wait_for_timeout(180)
        shot('jump')
        if not proxy:
            # Synthetic visibility transition independent of headless window focus.
            p.evaluate('''() => {
                Object.defineProperty(document,'hidden',{configurable:true,value:true});
                document.dispatchEvent(new Event('visibilitychange'));
            }''')
            hidden=p.inner_text('#pace')
            p.wait_for_timeout(700)
            assert hidden==p.inner_text('#pace')
            p.evaluate('''() => {
                delete document.hidden;
                document.dispatchEvent(new Event('visibilitychange'));
            }''')
            p.wait_for_function("v=>document.querySelector('#pace').innerText!==v",arg=hidden)
        click('#exitRun')
        p.wait_for_selector('#exitPrompt:visible')
        assert '已暂停' in p.inner_text('#exitNote') and '对手' not in p.inner_text('#exitNote')
        frozen=p.inner_text('#pace')
        p.wait_for_timeout(900)
        assert p.inner_text('#pace')==frozen
        click('#stay')
        p.wait_for_function("value=>document.querySelector('#pace').innerText!==value",arg=frozen)
        print(mode,'started and resumed',p.inner_text('#pace'),p.get_attribute('#game','data-quality'))
        screen('result')
        shot('result')
        print(mode,p.inner_text('#result'))
        assert '米' in p.inner_text('#verdict') and '瓜子' in p.inner_text('#summary')
        assert '对手' not in p.inner_text('#result') and '平局' not in p.inner_text('#result')
        click('#retry')
        screen('countdown')
        p.wait_for_function("document.querySelector('#seeds').textContent==='0'")
        assert p.get_attribute('#life','aria-label')=='耐久 5/5'
        screen('running')
        click('#exitRun');click('#confirmExit')
        screen('home')
        assert not sockets,sockets
        assert p.is_visible('#net') and p.is_enabled('#create')
        if not base.startswith('https:'):
            click('#create')
            p.wait_for_selector('#number:visible')
            peer=b.new_page()
            peer.goto(base+'?view=light&roomId='+p.inner_text('#number'))
            peer.click('#ready')
            click('#ready')
            screen('running')
            p.wait_for_selector('#relative:visible')
            assert '对手' in p.inner_text('#relative')
            click('#exitRun')
            assert '对手' in p.inner_text('#exitNote')
            click('#confirmExit')
            peer.wait_for_selector('#invite:visible')
            peer.click('#leave')
            click('#solo')
            screen('countdown')
            assert not p.is_visible('#rival')
            click('#exitRun');click('#confirmExit')
            screen('home')
            assert len(sockets)==1,sockets
        assert not errors,errors
        print('PASS local-only trial, result, retry, exit',mode)
    finally:
        if errors: print(errors[:3])
        b.close()
