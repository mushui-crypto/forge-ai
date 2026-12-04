"""Read-only signoff. Worker checks are mandatory when a worker is configured.
Bearer stays in process environment; no generation/job endpoints are called.
"""
import hashlib, json, os, pathlib, re, sys, urllib.request
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise SystemExit("STOP: unexpected redirect")
opener = urllib.request.build_opener(NoRedirect)
mode = os.environ.get('RELEASE_WORKER_MODE', 'required')
if mode not in ('required', 'absent'):
    raise SystemExit('STOP: RELEASE_WORKER_MODE must be required or absent')
if mode == 'required' and len(sys.argv) != 4:
    raise SystemExit('STOP: worker URL required when RELEASE_WORKER_MODE=required')
if mode == 'absent' and len(sys.argv) != 3:
    raise SystemExit('STOP: omit worker URL when RELEASE_WORKER_MODE=absent')
root, dist = sys.argv[1:3]
worker = sys.argv[3] if mode == 'required' else None
dist = pathlib.Path(dist).resolve()
def get(url, token=None):
    headers = {'User-Agent': 'curl/8'}
    if token: headers['Authorization'] = 'Bearer '+token
    with opener.open(urllib.request.Request(url, headers=headers), timeout=10) as r:
        return r.read()
health = json.loads(get(root.rstrip('/')+'/api/v1/health'))
if (health.get('status') or (health.get('data') or {}).get('status')) != 'ok':
    raise SystemExit('STOP: public health')
html = get(root).decode()
assets = set(re.findall(r'(?:src|href)=["\x27](/assets/[^"\x27]+\.(?:js|css))["\x27]', html))
if not assets:
    raise SystemExit('STOP: no root JS/CSS references')
for asset in assets:
    local = (dist / asset.lstrip('/')).resolve()
    if not local.is_relative_to(dist) or hashlib.sha256(get(root.rstrip('/')+asset)).digest() != hashlib.sha256(local.read_bytes()).digest():
        raise SystemExit('STOP: public static hash drift')
if mode == 'required':
    try:
        get(worker.rstrip('/')+'/health')
    except urllib.error.HTTPError as error:
        if error.code != 401: raise
    else:
        raise SystemExit('STOP: worker anonymous health must reject')
    data = json.loads(get(worker.rstrip('/')+'/health', os.environ['RELEASE_WORKER_TOKEN']))
    # Keep health payload contract explicit in the operator's reviewed expected JSON.
    expected = json.loads(pathlib.Path(os.environ['RELEASE_WORKER_EXPECTED']).read_text())
    if data.get("configured") is not True or set(data.get("skills", [])) != {"character-layer-separation", "character-multiview", "game-ui-layer-reconstruction"} or data != expected:
        raise SystemExit('STOP: worker health differs from reviewed configured skills contract')
    print('public health, all root JS/CSS hashes and worker authentication/health contract passed')
else:
    print('public health and all root JS/CSS hashes passed; worker check skipped because no worker is configured')
