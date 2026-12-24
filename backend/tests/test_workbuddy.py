import asyncio,sys,json
from pathlib import Path
import pytest
from app.services.runners import workbuddy_runner as wb,get_runner
from app.services.runners.base import RunnerRequest
from app.models import AgentUpdate

@pytest.mark.parametrize("tier",wb.LEVELS)
def test_wb(tier,tmp_path,monkeypatch):
    stub=tmp_path/'stub.py'
    stub.write_text("""import sys,json,os
a=sys.argv
assert a[a.index('--model')+1]=='glm-5.4'
assert a[a.index('--effort')+1]==os.environ['TEST_LEVEL']
assert a[a.index('--resume')+1]=='test-id'
assert 'OPENAI_API_KEY' not in os.environ
assert sys.stdin.buffer.read().decode().endswith('你好')
print(json.dumps(dict(type='result',result='ok',session_id='test-id',usage=dict(input_tokens=4,output_tokens=1))))
""",encoding='utf8')
    monkeypatch.setenv('TEST_LEVEL',tier)
    monkeypatch.setenv('OPENAI_API_KEY','unused')
    monkeypatch.setattr(wb,'catalog',lambda:(sys.executable,stub,stub,{}))
    a=AgentUpdate(engine="workbuddy",model='glm-5.4',reasoning_effort=tier)
    result=asyncio.run(get_runner(a.engine).run(RunnerRequest(prompt='你好',model=a.model,reasoning_effort=tier,workdir=str(tmp_path),session_id='test-id')))
    assert result.ok and result.output=='ok' and result.effort_used==tier and result.input_tokens==4

def test_missing(monkeypatch):
    monkeypatch.setattr(wb,'catalog',lambda:('',None,None,{}))
    r=asyncio.run(get_runner('workbuddy').run(RunnerRequest(prompt='x')))
    assert not r.ok and 'WorkBuddy' in r.error
