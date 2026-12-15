"""Exercise real transport and signed reads. Run only against a local runner."""
import os
import re
import subprocess
import json
from browser import browser, pair, start, sync_playwright, root

server='http://127.0.0.1:'+os.environ.get('RUNNER_PORT','2568')

def fetch(code,path):
    return subprocess.run(['node','tools/runner-diagnostics/fetch.mjs',code,str(path)],
        env={**os.environ,'SQUEAK_SERVER':server},capture_output=True,text=True)

def tickets(p):
    return re.findall(r'服务器 #(\d{8}) · 已收 3/3',p.locator('#incidents').inner_text())

with sync_playwright() as pw:
    b=browser(pw)
    a,m=pair(b)
    start(a,m)
    for p in (a,m):
        p.click('#net')
    a.keyboard.press('ArrowRight')
    a.click('#mark')
    for p in (a,m):
        p.wait_for_function("document.querySelector('#incidents').innerText.includes('已收 3/3')",timeout=18000)
    old,=tickets(a)
    assert tickets(m)==[old]
    print('First report confirmed',old,flush=True)
    path=root/('first-'+old+'.json')
    first=fetch(old,path)
    assert first.returncode==0, first.stderr
    sample=json.loads(path.read_text())
    assert sample['incident']['reportId']==old
    assert all(sample[s]['mark']['incidentId']==sample['incident']['incidentId'] for s in ['clientA','clientB','server'])
    subprocess.run(['node','tools/runner-diagnostics/index.mjs',str(path),'replay'],check=True)
    assert a.request.post(server+'/v3/diagnostics/read').status==403
    for p in (m,a,m):
        p.click('#mark')
        p.wait_for_timeout(300)
    for p in (a,m):
        p.wait_for_function("""()=>document.querySelectorAll('.copyReport').length===4 &&
          document.querySelector('#incidents').innerText.split('已收 3/3').length===5""",timeout=21000)
    ids=tickets(a)
    assert len(set(ids))==4 and set(ids)==set(tickets(m))
    b.close()
    expired=fetch(old,path)
    assert expired.returncode!=0 and '未找到' in expired.stderr
    for code in ids[:3]:
        result=fetch(code,root/(code+'.json'))
        assert result.returncode==0,result.stderr
    print('Oldest evicted, latest three retrieved without either browser',flush=True)
