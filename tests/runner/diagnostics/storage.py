"""IndexedDB eviction, redaction, interrupted collection and error isolation."""
from browser import browser, pair, start, sync_playwright, export, url

with sync_playwright() as pw:
    b=browser(pw)
    a,m=pair(b)
    for i in range(23):
        a.click('#mark')
    a.click('#net')
    a.wait_for_function("""()=>{
      const rows=document.querySelectorAll('#incidents>div')
      return rows.length===20 && rows[0].textContent.includes('#023') && rows[19].textContent.includes('#004')
    }""")
    a.reload()
    a.click('#net')
    a.wait_for_selector('#incidents>div')
    assert a.locator('#incidents>div').count()==20
    a.close()
    m.close()
    a,m=pair(b)
    start(a,m)
    a.evaluate("""()=>{window.dispatchEvent(new ErrorEvent('error',{message:'secret token abc?room=123456'}))}""")
    a.click('#net')
    a.wait_for_function("document.querySelector('#incidents>div')?.innerText.includes('本端预存')")
    a.goto(url)
    a.click('#net')
    a.wait_for_selector('#incidents>div')
    item=export(a,'#incidents>div button','draft.json')
    assert item['clientA']['coverage']['postShort']
    assert 'secret' not in str(item)
    b.close()
    b=browser(pw)
    def fail(page):
        page.route('**/diagnostics/index.mjs',lambda route:route.abort())
    a,m=pair(b,script=fail)
    start(a,m)
    a.keyboard.press('ArrowRight')
    a.wait_for_function('squeakReport().state.x===1.25')
    assert a.locator('#diagnostics').is_hidden()
    assert a.locator('#mark').is_hidden()
    b.close()
