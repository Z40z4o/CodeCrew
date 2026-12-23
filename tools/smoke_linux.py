"""Linux browser test. Requires Playwright and Chromium; runs a local CLI simulator."""
from pathlib import Path
import os,sys,tempfile,subprocess,time, httpx,socket
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
tmp=Path(tempfile.mkdtemp())
stub=tmp/'cli'
stub.write_text("""#!/usr/bin/env python3
import sys,os,json,pathlib
q=sys.stdin.read()
p=pathlib.Path.cwd()
assert '.worktrees' in p.parts
if '标题: api-source' in q:
    (p/'calc.py').write_text('def add(a,b): return a+b\\n')
elif '标题: api-consumer' in q:
    assert (p/'calc.py').exists()
    (p/'verify.py').write_text('from calc import add\\nassert add(2,3)==5\\n')
else:
    (p/'result.txt').write_text('delivered')
print(json.dumps(dict(type='thread.started',thread_id='smoke-thread')))
print(json.dumps(dict(type='turn.completed',usage={'input_tokens':100,'cached_input_tokens':45,'output_tokens':15})))
pathlib.Path(sys.argv[sys.argv.index('-o')+1]).write_text('OK [TASK_DONE]')
""")
stub.chmod(0o700)
with socket.socket() as s:
 s.bind(('127.0.0.1',0)); port=s.getsockname()[1]
url=f'http://127.0.0.1:{port}'
env=dict(os.environ,HOME=str(tmp),CODEX_HOME=str(tmp/'.codex'),ACH_DB_PATH=str(tmp/'data/db'),ACH_DATA_DIR=str(tmp/'data'),ACH_DRIVE_ROOT=str(tmp/'drive'),ACH_PROJECTS_ROOT=str(tmp/'projects'),ACH_CODEX_BIN=str(stub),PYTHONDONTWRITEBYTECODE='1')
log=open(tmp/'log','w')
def start():
 global server
 server=subprocess.Popen([sys.executable,'-m','uvicorn','app.main:app','--host','127.0.0.1','--port',str(port)],env=env,cwd=root/'backend',stdout=log,stderr=log)
 for _ in range(120):
    try:
        if c.get('/api/agents').is_success:return
    except httpx.ConnectError: pass
    time.sleep(.15)
 raise RuntimeError('server failed')
def stop():
 server.terminate(); server.wait(timeout=12)
c=httpx.Client(base_url=url,timeout=45,trust_env=False)
def post(path,**data):
 r=c.post('/api/'+path,json=data)
 if not r.is_success:raise ValueError((path,r.text))
 return r.json()
def get(path):return c.get('/api/'+path).raise_for_status().json()
print('server',tmp,flush=True)
try:
 start()
 for a in get('agents'):
    c.patch('/api/agents/'+a['id'],json={'engine':'codex' if a['id'] in ('coder','qa') else 'mock'}).raise_for_status()
 ws=tmp/'source'
 gate='python -B -c "from pathlib import Path; p=Path(\'verify.py\'); exec(p.read_text()) if p.exists() else None"'
 cid=post('channels',name='CodeCrew-Smoke',workspace_path=str(ws),member_agent_ids=['coder','qa'],quality_gates=[dict(name='verify',command=gate)])['id']
 def run(title,owner,deps):
    t=post('tasks',channel_id=cid,title=title,assigned_to_agent_id=owner,depends_on=deps)
    x=post('tasks/'+t['id']+'/run?sync=true')
    assert x['status']=='in_review',x
    return x
 a=run('api-source','coder',[])
 b=run('api-consumer','qa',[a['id']])
 assert (Path(b['worktree_path'])/'calc.py').is_file()
 assert c.post('/api/tasks/'+b['id']+'/review',json={'action':'approve_merge'}).status_code==409
 post('tasks/'+a['id']+'/review',action='approve')
 assert not (ws/'calc.py').exists()
 print("PASS real HTTP, external CLI simulator, Git handoff, gates and upstream review",flush=True)
 with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('SMOKE_BROWSER'),args=['--no-sandbox','--disable-gpu'])
    page=browser.new_page(viewport={'width':1366,'height':900},locale='en-US')
    page.set_default_timeout(15000)
    errs=[]
    page.on('pageerror',lambda e: errs.append(str(e)))
    page.goto(url,wait_until="networkidle")
    page.get_by_test_id('home-launchpad').wait_for()
    page.get_by_text('CodeCrew-Smoke',exact=True).first.click()
    page.get_by_test_id('project-tab-flow').click()
    page.get_by_test_id('dag-node-'+b['id']).click()
    page.get_by_text('Approve & merge into',exact=False).first.click()
    for _ in range(80):
        if (ws/'verify.py').is_file():break
        page.wait_for_timeout(250)
    assert (ws/'verify.py').exists(),page.locator('body').inner_text()[-1400:]
    subprocess.run([sys.executable,'-B','verify.py'],cwd=ws,check=True)
    print("PASS Chromium approval and merged Python import",flush=True)
    page.get_by_test_id('open-race-mode-btn').click()
    page.locator('form input[required]').last.fill('same-title')
    form=page.locator('form').last
    form.locator('select').nth(0).select_option('coder')
    form.locator('select').nth(1).select_option('qa')
    form.locator('button[type=submit]').click()
    for _ in range(60):
        tasks=get('tasks?channel_id='+cid)
        race=[t for t in tasks if t['race_group_id']]
        if len(race)==2 and all(t['status']=='in_review' for t in race): break
        page.wait_for_timeout(300)
    assert len(race)==2 and all(t['status']=='in_review' for t in race),page.locator('body').inner_text()[-800:]
    page.get_by_test_id('dag-node-'+race[0]['id']).click()
    page.get_by_text('Approve & merge into',exact=False).first.click()
    for _ in range(80):
        if (ws/'result.txt').is_file():break
        page.wait_for_timeout(250)
    assert (ws/'result.txt').exists()
    assert not errs,errs
    print("PASS Chromium race and selection; no JS exceptions",flush=True)
    browser.close()
 stop(); start()
 assert {t['race_outcome'] for t in get('tasks?channel_id='+cid) if t['race_group_id']}=={'winner','archived'}
 assert get('usage')['today_calls']==4
 print("PASS restart, SQLite persistence, usage",flush=True)
finally:
 if server.poll() is None: stop()
