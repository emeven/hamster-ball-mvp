"""Same two local clients and inputs. Measure complete rAF + diagnostic callback self time."""
from browser import browser, pair, start, sync_playwright
import math
import json

def instrument(a):
    a.add_init_script("""window.samples=[]; window.cost=0
      const request=window.requestAnimationFrame.bind(window)
      window.requestAnimationFrame=cb=>request(t=>{
        if(cb.name!=='render') return cb(t)
        const start=performance.now()
        cb(t)
        window.samples.push([t,performance.now()-start,window.cost])
        window.cost=0
      })""")
    def instrument_file(route):
        response=route.fetch()
        route.fulfill(response=response,body=response.text()+"""
        // Only top-level calls, without counting nested methods twice.
        let depth=0
        for (const k of Object.getOwnPropertyNames(Observer.prototype)) {
          if(k==='constructor') continue
          const fn=Observer.prototype[k]
          Observer.prototype[k]=function(...args) {
            const start=!depth++ && performance.now()
            try {return fn.apply(this,args)}
            finally { if(!--depth) window.cost+=performance.now()-start }
          }
        }
        """)
    a.route('**/diagnostics/observe.mjs',instrument_file)

def stats(samples):
    def q(values,p):
        return round(sorted(values)[math.ceil(len(values)*p)-1],3)
    times,main,diag=zip(*samples)
    frames=[y-x for x,y in zip(times,times[1:])]
    return {'frames':len(times),'rafP95':q(main,.95),'diagP95':q(diag,.95),
            'diagMean':round(sum(diag)/len(diag),4),'p95':q(frames,.95),'p99':q(frames,.99),
            'over50':sum(t>50 for t in frames)}

with sync_playwright() as pw:
    results={}
    for mode in ['off','30','60']:
        b=browser(pw)
        a,m=pair(b,mode,script=instrument)
        start(a,m)
        a.wait_for_timeout(500)
        a.evaluate('samples=[]')
        for i in range(12):
            a.keyboard.press(['ArrowLeft','ArrowRight','ArrowRight','ArrowLeft'][i%4])
            m.keyboard.press(['ArrowUp','ArrowDown'][i%2])
            a.wait_for_timeout(450)
        before=a.evaluate('samples.splice(0)')
        if mode=='off':
            assert a.locator('#mark').is_hidden()
        else:
            a.click('#mark')
        a.wait_for_timeout(6800)
        after=a.evaluate('samples')
        assert a.evaluate('squeakReport().state.x===0')
        assert (mode=='off')==all(row[2]==0 for row in before)
        results[mode]=[stats(before),stats(after)]
        print(mode,json.dumps(results[mode]),flush=True)
        b.close()
