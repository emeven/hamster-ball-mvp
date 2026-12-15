"""Full-route B script. Artificial delay on A14 only, with a real left-arrow event."""
from browser import browser, start, pair, sync_playwright, wait_complete, export
with sync_playwright() as pw:
    b = browser(pw)
    a,m = pair(b,route='full')
    a.evaluate('window.late=14')
    start(a,m)
    for p in (a,m):
        p.evaluate("""async ()=>{
          const {getScript}=await import('./shared/levels/index.mjs')
          const role=squeakReport().info.role
          const edges=getScript('B').filter(i=>i.role===role && !(role==='A' && i.at===37100))
          setInterval(()=>{
            const t=framesSeen.at(-1)?.predicted.t
            while(edges.length && t>=edges[0].at) {
              const k=edges.shift().action
              document.body.dispatchEvent(new KeyboardEvent('keydown',
                {code:'Arrow'+k[0].toUpperCase()+k.slice(1),bubbles:true}))
            }
          },5)
        }""")
    a.wait_for_function('framesSeen.at(-1)?.predicted.t>=37100',timeout=43000,polling=5)
    a.keyboard.press('ArrowLeft')
    a.wait_for_timeout(400)
    a.keyboard.press('F8')
    a.click('#net')
    wait_complete(a,2)
    a.wait_for_timeout(1500)
    print(a.locator('#incidents>div>div').all_text_contents())
    sample=export(a,'#incidents>div:has-text("手动"):has-text("3/3") button','long.json')
    for name in ['clientA','clientB','server']:
        part = sample[name]
        print(name,part['coverage'])
        assert not part['coverage'].get('observerError')
        assert not part['coverage']['preShort'] and not part['coverage']['postShort']
        assert part['coverage']['dropped']==0
    assert sample['summary']['status']=='rejected' and sample['summary']['reason']=='late'
    assert any(r['kind']=='CONTACT' for r in sample['server']['rows'])
    assert any(r['kind']=='CORRECTION' and r['after']['target']==1 for r in sample['clientA']['rows'])
    b.close()
