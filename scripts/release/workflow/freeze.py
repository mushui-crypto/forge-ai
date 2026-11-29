"""Create exact manifests from a clean export; prove source paths and bytes against Git."""
import hashlib, json, pathlib, subprocess, sys
revision, directory, output = sys.argv[1:]
root = pathlib.Path(directory)
out = pathlib.Path(output)
out.mkdir(exist_ok=True)
tracked = subprocess.check_output(['git','ls-tree','-r','--name-only',revision,'src','server'], text=True).splitlines()
for name in tracked:
    blob = subprocess.check_output(['git','show',revision+':'+name])
    if (root/name).is_symlink() or (root/name).read_bytes() != blob:
        raise SystemExit('STOP: export differs from Git: '+name)
files = {}
for p in root.rglob('*'):
    if p.is_symlink():
        raise SystemExit('STOP: symlink in export')
    if p.is_file():
        files[p.relative_to(root).as_posix()] = hashlib.sha256(p.read_bytes()).hexdigest()
source = {k:v for k,v in files.items() if k.startswith(('src/','server/'))}
if set(source) != set(tracked):
    raise SystemExit('STOP: extra or missing source paths')
manifest = {k:v for k,v in files.items() if k.startswith(('src/','server/','dist/'))}
if not any(k.startswith('dist/') for k in manifest):
    raise SystemExit('STOP: missing built dist')
(out/'provenance.json').write_text(json.dumps(manifest,sort_keys=True,indent=2)+'\n')
(out/'archive-manifest.json').write_text(json.dumps(files,sort_keys=True,indent=2)+'\n')
print('Git source bytes verified; manifests written (dist build origin requires separate build evidence)')
