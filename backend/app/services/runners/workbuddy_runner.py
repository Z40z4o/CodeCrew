from __future__ import annotations
import functools,subprocess,sys
import asyncio,json,os,re,shutil,time
from pathlib import Path
from .base import AgentRunner,RunnerResult,kill_process_tree
from ...config import hidden_subprocess_kwargs

HOME=Path.home()
WB=HOME/'.workbuddy'
ENTRY='resources/app.asar.unpacked/cli/dist/codebuddy-lite-wb.mjs'
LEVELS=('minimal','low','medium','high','xhigh','max')

def versions(folder):
    if not folder.is_dir():return []
    return sorted((p for p in folder.iterdir() if re.fullmatch(r'[0-9]+(?:[.-][0-9]+)*',p.name)),key=lambda p:tuple(map(int,re.split('[.-]',p.name))),reverse=True)

def locate():
    roots=[]
    custom=os.getenv('ACH_WORKBUDDY_HOME','').strip().strip('"')
    config=HOME/'.workbuddy'/'codecrew-install.txt'
    if not custom and config.is_file():
        custom=config.read_text(encoding='utf-8-sig').strip().strip('"')
    if custom:roots.append(Path(custom))
    if os.name=='nt':
        import winreg
        for hive in (winreg.HKEY_CURRENT_USER,winreg.HKEY_LOCAL_MACHINE):
            try:
                with winreg.OpenKey(hive,r'Software\Microsoft\Windows\CurrentVersion\Uninstall') as k:
                    for i in range(winreg.QueryInfoKey(k)[0]):
                        name=winreg.EnumKey(k,i)
                        if 'workbuddy' not in name.lower():continue
                        with winreg.OpenKey(k,name) as sub:
                            for key in ['InstallLocation','DisplayIcon','UninstallString']:
                                try:
                                    path=Path(winreg.QueryValueEx(sub,key)[0].split(',')[0].strip('"'))
                                    roots.append(path.parent if path.suffix.lower()=='.exe' else path)
                                except OSError: pass
            except OSError:pass
    roots.extend([HOME/'AppData/Local/Programs/WorkBuddy',HOME/'AppData/Local/WorkBuddy',Path(os.getenv('ProgramFiles','C:/Program Files'))/'WorkBuddy'])
    for drive in 'CDEFG':
        for folder in ('WorkBuddy','wbd/WorkBuddy','Program Files/WorkBuddy'):
            roots.append(Path(drive+':/'+folder))
    for root in roots:
        try:
            for v in versions(root/'versions')+[root]:
                entry=v/ENTRY
                if entry.is_file():
                    node=next((p/'node.exe' for p in versions(WB/'binaries/node/versions') if (p/'node.exe').is_file()),None) or shutil.which('node')
                    return str(node or ''),entry
        except OSError:continue
    return '',None

def environment(c,e):
    env=dict(os.environ,ACC_PRODUCT_CONFIG_PATH=str(c),WORKBUDDY_CONFIG_DIR=str(WB),CODEBUDDY_CONFIG_DIR=str(WB),WORKBUDDY_RESOURCES_PATH=str(e.parents[3]))
    for key in ('ACC_PRODUCT_CONFIG_V3','ACC_PRODUCT_CONFIG_V2','ACC_PRODUCT_CONFIG','ELECTRON_RUN_AS_NODE','CODEBUDDY_API_KEY','CODEBUDDY_AUTH_TOKEN','CODEBUDDY_BASE_URL','ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','ANTHROPIC_BASE_URL','OPENAI_API_KEY','OPENAI_BASE_URL'):
        env.pop(key,None)
    return env

@functools.lru_cache(4)
def supported(n,e,c,mtime):
    try:
        r=subprocess.run([n,str(e),'--help'],env=environment(c,e),cwd=str(WB),stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=22,**hidden_subprocess_kwargs())
        m=re.search(r'--model <model>[^\n]*?supported: *\(([^)]+)\)',r.stdout.decode('utf8','replace'))
        if m:return [s.strip() for s in m[1].split(',') if re.fullmatch('[a-zA-Z0-9._:/-]+',s.strip())]
    except (OSError,subprocess.TimeoutExpired):pass
    return []

def catalog():
    node,entry=locate()
    files=list((WB/'cache').glob('acc-product-config-v3-*.json'))
    files.sort(key=lambda p:p.stat().st_mtime,reverse=True)
    if entry:files.append(entry.parent.parent/'product.json')
    models={'auto':'自动 / Auto'}
    disabled=set()
    config=None
    for file in files:
        try:
            d=json.loads(file.read_bytes())
            if d.get('productName')!='WorkBuddy' or d.get('endpoint','').rstrip('/')!='https://www.workbuddy.cn' or not d.get('models'):continue
            if not config:config=file
            for m in d['models']:
                key=m.get('id','')
                if not re.fullmatch('[a-zA-Z0-9._:/-]{1,120}',key):continue
                if m.get('disabled') or m.get('videoGeneration'):disabled.add(key)
                if key not in disabled:models.setdefault(key,str(m.get('name') or key))
        except (OSError,ValueError,TypeError,AttributeError):continue
    if not config:
        for key in ('glm-5v-turbo','glm-5.1','glm-5.0-turbo','glm-5.0','glm-4.7','kimi-k2.5','minimax-m2.7','deepseek-v3-2-volc'):models[key]=key
    if config and node and entry:
        ids=supported(node,entry,config,config.stat().st_mtime_ns)
        if ids:models={'auto':'跟随 WorkBuddy / Default',**{k:models.get(k,k) for k in ids}}
    return node,entry,config,models

def status():
    n,e,c,m=catalog()
    return dict(ready=bool(n and e and c),models=m,efforts=LEVELS)

class WorkBuddyRunner(AgentRunner):
    engine_name='workbuddy'
    async def run(self,req,on_log=None):
        start=time.monotonic()
        level={'none':'minimal','ultra':'max'}.get(req.reasoning_effort,req.reasoning_effort)
        model=req.model or 'auto'
        def result(ok,msg,**kw):
            return RunnerResult(ok=ok,output=msg if ok else '',error=None if ok else msg,engine='workbuddy',model_used=model,effort_used=level,duration_ms=int((time.monotonic()-start)*1000),**kw)
        n,e,c,models=await asyncio.to_thread(catalog)
        if not (n and e and c):return result(False,'请安装并登录大陆版 WorkBuddy，首次启动后重试。自定义安装目录请设置 ACH_WORKBUDDY_HOME。')
        if req.images:return result(False,'WorkBuddy CLI 当前仅支持文本，请移除图片附件。')
        if level not in LEVELS or not re.fullmatch('[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,119}',model):return result(False,'WorkBuddy 模型或强度无效')
        args=[n,str(e),'-p','--output-format','json','--effort',level]
        if model!='auto':args+=['--model',model]
        if req.mode=='work' and req.can_execute_code:args+=['--permission-mode','acceptEdits']
        else:args+=['--tools','']
        if req.session_id:args+=['--resume',req.session_id]
        elif not req.persist_session:args+=['--no-session-persistence']
        env=environment(c,e)
        if on_log:await on_log(f'[WorkBuddy CN] {model} / {level}')
        try:
            proc=await asyncio.create_subprocess_exec(*args,cwd=req.workdir or None,env=env,stdin=-1,stdout=-1,stderr=-1,**hidden_subprocess_kwargs())
            try:
                out,err=await asyncio.wait_for(proc.communicate((req.system_prompt+'\n\n'+req.prompt).encode()),req.timeout_sec or None)
            except (asyncio.CancelledError,asyncio.TimeoutError):
                await kill_process_tree(proc)
                raise
        except asyncio.TimeoutError:return result(False,'WorkBuddy 请求超时')
        except OSError as ex:return result(False,'WorkBuddy 启动失败 '+str(ex))
        data={}
        for line in reversed(out.decode('utf8','replace').splitlines()):
            try: obj=json.loads(line)
            except ValueError:continue
            if isinstance(obj,dict) and ('result' in obj or obj.get('type')=='result'):
                data=obj
                break
        if proc.returncode or data.get('is_error') or not isinstance(data.get('result'),str) or not data['result'].strip():
            return result(False,f'WorkBuddy CLI 未返回有效结果（退出码 {proc.returncode}），请确认大陆版登录、网络、模型权限及 CLI 版本。')
        u=data.get('usage') or {}
        cache=int(u.get('cache_read_input_tokens') or 0)
        return result(True,data['result'],session_id=data.get('session_id') or req.session_id,input_tokens=int(u.get('input_tokens') or 0)+cache,output_tokens=int(u.get('output_tokens') or 0),cache_read_tokens=cache)
