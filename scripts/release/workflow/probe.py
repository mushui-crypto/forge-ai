"""Read-only signoff. Run with extracted immutable image dist and internal worker URL.
Bearer stays in process environment; no generation/job endpoints are called.
"""
import hashlib, json, os, pathlib, re, sys, urllib.request
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise SystemExit("STOP: unexpected redirect")
opener = urllib.request.build_opener(NoRedirect)
root, dist, worker = sys.argv[1:]
dist = pathlib.Path(dist).resolve()
def get(url, token=None):
    headers = {'Authorization': 'Bearer '+token} if token else {}
    with opener.open(urllib.request.Request(url, headers=headers), timeout=10) as r:
        return r.read()
health = json.loads(get(root.rstrip('/')+'/api/v1/health'))
if health.get('status') != 'ok':
    raise SystemExit('STOP: public health')
html = get(root).decode()
assets = set(re.findall(r'(?:src|href)=["\x27](/assets/[^"\x27]+\.(?:js|css))["\x27]', html))
if not assets:
    raise SystemExit('STOP: no root JS/CSS references')
for asset in assets:
    local = (dist / asset.lstrip('/')).resolve()
    if not local.is_relative_to(dist) or hashlib.sha256(get(root.rstrip('/')+asset)).digest() != hashlib.sha256(local.read_bytes()).digest():
        raise SystemExit('STOP: public static hash drift')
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
