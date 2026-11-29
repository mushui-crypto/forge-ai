import os
import hashlib,json,pathlib,sys
expected=json.loads(pathlib.Path(os.environ['RELEASE_PROVENANCE']).read_text())
for directory in sys.argv[1:]:
    root=pathlib.Path(directory)
    actual={str(p.relative_to(root)):hashlib.sha256(p.read_bytes()).hexdigest()
            for name in ('dist','src','server') for p in (root/name).rglob('*') if p.is_file()}
    if actual != expected:
        raise SystemExit('STOP: source/build file manifest mismatch')
print('source/build manifest verified')
