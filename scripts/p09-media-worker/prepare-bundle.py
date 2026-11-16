"""Build only the qualification harness and six integrity-checked Linux sharp packages."""
import base64, hashlib, io, json, shutil, sys, tarfile, urllib.request
from pathlib import Path
root=Path(__file__).resolve().parents[2]
out=Path(sys.argv[1]).resolve()
if out.exists(): raise SystemExit('output must not exist')
out.mkdir(parents=True)
lock=json.loads((root/'package-lock.json').read_text())['packages']
manifest={}
for name in ['sharp','@img/colour','detect-libc','semver','@img/sharp-linux-x64','@img/sharp-libvips-linux-x64']:
    entry=lock['node_modules/'+name]
    url=entry['resolved']
    if not url.startswith('https://registry.npmjs.org/'): raise ValueError('unexpected registry')
    data=urllib.request.urlopen(url,timeout=60).read()
    algo,digest=entry['integrity'].split('-',1)
    assert base64.b64encode(hashlib.new(algo,data).digest()).decode()==digest
    dest=out/'node_modules'/name
    dest.mkdir(parents=True)
    with tarfile.open(fileobj=io.BytesIO(data),mode='r:gz') as tar:
        for item in tar:
            parts=Path(item.name).parts
            if parts[0]!='package' or '..' in parts: raise ValueError('unsafe package')
            target=dest.joinpath(*parts[1:])
            if item.isdir(): target.mkdir(parents=True,exist_ok=True)
            elif item.isfile():
                target.parent.mkdir(parents=True,exist_ok=True)
                target.write_bytes(tar.extractfile(item).read())
                target.chmod(0o755 if item.mode & 0o111 else 0o644)
            else: raise ValueError('unsupported archive entry')
    manifest[name]={'version':entry['version'],'integrity':entry['integrity']}
for file in ['runtime.py','admin_recovery.py','decoder.mjs','verify.py']:
    shutil.copyfile(root/'scripts/p09-media-worker'/file,out/file)
shutil.copyfile(root/'server/src/modules/workflow-runtime/image-decode.mjs',out/'image-decode.mjs')
shutil.copytree(root/'scripts/p09-media-worker/units',out/'units')
(out/'fixtures').mkdir()
(out/'dependencies.json').write_text(json.dumps(manifest,indent=2)+'\n')
(out/'decoder-source.sha256').write_text(hashlib.sha256((out/'image-decode.mjs').read_bytes()).hexdigest()+'\n')
print(out)
