"""Strict reviewed-fragment transformation; reject unknown layout."""
import json, os, pathlib, re, sys
mode, source, target = sys.argv[1:4]
s = pathlib.Path(source).read_text()
if mode == 'gate':
    original = pathlib.Path(os.environ['RELEASE_CADDY_ORIGINAL']).read_text()
    if not original or s.count(original) != 1 or '@release_writes' in s or not original.endswith('}\n'):
        raise SystemExit('STOP: unknown or duplicate site fragment')
    head, body = original.split('{\n', 1)
    body = body.rsplit('}\n', 1)[0]
    gated = head + '{\n  route {\n    @release_writes method POST PUT PATCH DELETE\n    respond @release_writes "Maintenance" 503\n' + body + '  }\n}\n'
    s = s.replace(original, gated, 1)
elif mode in ('image', 'rollback'):
    old = os.environ['RELEASE_OLD_TAG']
    identity = os.environ['RELEASE_OLD_ID'] if mode == 'rollback' else os.environ['RELEASE_CANDIDATE']
    if s.count(old) != 1 or not re.fullmatch(r'sha256:[a-f0-9]{64}', identity):
        raise SystemExit('STOP: unknown compose image')
    s = s.replace(old, identity, 1)
elif mode == 'flags':
    a = json.loads(s)['services']['app']
    b = json.loads(pathlib.Path(target).read_text())['services']['app']
    if {k:v for k,v in a.items() if k != 'image'} != {k:v for k,v in b.items() if k != 'image'}:
        raise SystemExit('STOP: app configuration drift')
    if not re.fullmatch(r'sha256:[a-f0-9]{64}', b['image']):
        raise SystemExit('STOP: mutable image')
    sys.exit(0)
else:
    raise SystemExit('STOP: unknown mode')
pathlib.Path(target).write_text(s)
