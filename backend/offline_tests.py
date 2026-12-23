"""Offline fallback for this repository's simple function tests, without pytest.
Use python -m pytest where available. No assertion rewriting or plugin support.
"""
import contextlib, inspect, os, sys, tempfile, traceback, types, unittest.mock as mock
from pathlib import Path

class Patches:
    def __init__(self, stack):
        self.stack = stack
    def setenv(self, name, val):
        self.stack.enter_context(mock.patch.dict(os.environ, {name:val}))
    def setattr(self, *args):
        self.stack.enter_context(mock.patch(*args) if len(args)==2 else mock.patch.object(*args))

def load(path):
    mod = types.ModuleType(path.stem)
    mod.__file__ = str(path.resolve())
    sys.modules[path.stem] = mod
    src = path.read_text('utf-8').replace('import pytest\n','').replace('@pytest.fixture()\n','')
    exec(compile(src, str(path), 'exec', dont_inherit=True),mod.__dict__)
    return mod

def main():
    tests = sorted(Path('tests').glob('test_*.py'),key=lambda p: (p.name not in ('test_api.py','test_hub_review.py'),p.name))
    count = failures = 0
    for mod in map(load,tests):
        for name,func in list(vars(mod).items()):
            if not name.startswith('test_') or not callable(func): continue
            if sys.argv[1:] and not any(s in name for s in sys.argv[1:]): continue
            count += 1
            try:
                with contextlib.ExitStack() as stack:
                    args = {'tmp_path':Path(stack.enter_context(tempfile.TemporaryDirectory(ignore_cleanup_errors=True))),
                            'monkeypatch':Patches(stack)}
                    def invoke(f):
                        return f(**{k:args[k] for k in inspect.signature(f).parameters})
                    params=inspect.signature(func).parameters
                    if 'client' in params or 'hub' in params:
                        args['client']=stack.enter_context(invoke(contextlib.contextmanager(mod.client)))
                    if 'hub' in params:
                        args['hub']=invoke(mod.hub)
                    invoke(func)
                print('PASS',name,flush=True)
            except Exception:
                failures+=1
                print('FAIL',name,flush=True)
                traceback.print_exc()
    print(count,'cases,',failures,'failures')
    return int(bool(failures or not count))

if __name__=='__main__':
    raise SystemExit(main())
