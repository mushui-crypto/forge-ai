"""Local Docker regressions only. Supply existing immutable base, Caddy and PG IDs.
No production defaults, published service ports, mounts, credentials or model calls.
"""
import json, os, pathlib, subprocess, sys, tempfile, uuid
P=pathlib.Path(__file__).resolve().parent
base,caddy,pg=sys.argv[1:]
for value in (base,caddy,pg):
    if not __import__('re').fullmatch('sha256:[a-f0-9]{64}',value):
        raise SystemExit('supply existing immutable local image IDs')
def run(*args,input=None):
    return subprocess.check_output(args,input=input,timeout=120)
def docker(*args,input=None): return run('docker',*args,input=input)
for identity in (base,caddy,pg): docker('image','inspect',identity)
prefix='release-regression-'+uuid.uuid4().hex[:10]
containers=[]; tags=[]
try:
    with tempfile.TemporaryDirectory() as temp:
        d=pathlib.Path(temp)
        # Import immutable ancestor through a dedicated local resolver tag (R3).
        ancestor=prefix+"-ancestor:local"; tags.append(ancestor)
        docker("tag",base,ancestor)
        assert json.loads(docker("image","inspect",ancestor))[0]["Id"] == base
        # Dirty synthetic inherited tree, including AppleDouble and dependency sentinel.
        (d/'Dockerfile.base').write_text('FROM '+ancestor+'\nUSER 0\nRUN mkdir -p /app/dist /app/src /app/server /app/node_modules && touch /app/dist/stale /app/src/._old /app/node_modules/preserve\nUSER 1000\n')
        tag=prefix+'-base:local'; tags.append(tag)
        docker('build','--pull=false','--network','none','-f',str(d/'Dockerfile.base'),'-t',tag,str(d))
        identity=json.loads(docker('image','inspect',tag))[0]['Id']
        (d/'identity').write_bytes(docker('image','inspect',identity))
        for path in ('dist','src','server'):
            (d/path).mkdir(); (d/path/'new').write_text('new')
        sha='a'*40
        (d/'Dockerfile.release').write_text('FROM '+tag+'\nCOPY --chown=node:node dist/ /app/dist/\nCOPY --chown=node:node src/ /app/src/\nCOPY --chown=node:node server/ /app/server/\nLABEL org.opencontainers.image.revision="'+sha+'"\n')
        env=dict(os.environ,RELEASE_SHA=sha,RELEASE_OLD_TAG=tag)
        subprocess.run(['python3',str(P/'dockerfile.py'),str(d/'Dockerfile.release'),str(d/'identity'),tag,str(d/'Dockerfile')],env=env,check=True)
        child=prefix+'-child:local'; tags.append(child)
        docker('build','--pull=false','--network','none','-t',child,str(d))
        docker('run','--rm','--network','none','--entrypoint','sh',child,'-ec','test ! -e /app/dist/stale; test ! -e /app/src/._old; test -e /app/node_modules/preserve; test -e /app/server/new')
        (d/'child.identity').write_bytes(docker('image','inspect',child))
        run('python3',str(P/'base_layers.py'),str(d/'identity'),str(d/'child.identity'),identity)
        # Extract exact built directories and run the shipped complete-content verifier.
        extracted=d/'extracted'; extracted.mkdir()
        inspect_name=prefix+'-extract'; containers.append(inspect_name)
        docker('create','--name',inspect_name,'--network','none',child)
        for part in ('dist','src','server'):
            docker('cp',inspect_name+':/app/'+part,str(extracted/part))
        import hashlib
        manifest={part+'/new':hashlib.sha256(b'new').hexdigest() for part in ('dist','src','server')}
        (d/'manifest').write_text(json.dumps(manifest))
        verify_env=dict(os.environ,RELEASE_PROVENANCE=str(d/'manifest'))
        subprocess.run(['python3',str(P/'provenance.py'),str(extracted)],env=verify_env,check=True)
        (extracted/'dist/stale').write_text('old')
        negative=subprocess.run(['python3',str(P/'provenance.py'),str(extracted)],env=verify_env)
        if negative.returncode==0: raise RuntimeError('stale content wrongly accepted')
        (extracted/'dist/stale').unlink()
        wrong=json.loads((d/'child.identity').read_text())
        wrong[0]['RootFS']['Layers'][0]='sha256:'+'0'*64
        (d/'wrong.identity').write_text(json.dumps(wrong))
        negative=subprocess.run(['python3',str(P/'base_layers.py'),str(d/'identity'),str(d/'wrong.identity'),identity])
        if negative.returncode==0: raise RuntimeError('wrong base layer accepted')
        # Real Caddy requests inside a network-none container: no host port required.
        site='http://fixture.local:8080 {\n  @storage path /storage /storage/*\n  handle @storage {\n    reverse_proxy 127.0.0.1:8082\n  }\n  handle {\n    reverse_proxy 127.0.0.1:8081\n  }\n}\n'
        rest='http://:8081 {\n @read method GET\n respond @read 200\n respond 405\n}\nhttp://:8082 {\n respond 201\n}\nhttp://outside.local:8080 {\n respond 202\n}\n'
        (d/'site').write_text(site); (d/'normal').write_text(site+rest)
        subprocess.run(['python3',str(P/'config.py'),'gate',str(d/'normal'),str(d/'gated')],env=dict(os.environ,RELEASE_CADDY_ORIGINAL=str(d/'site')),check=True)
        name=prefix+'-caddy'; containers.append(name)
        docker('create','--name',name,'--network','none',caddy,'caddy','run','--config','/etc/caddy/Caddyfile','--adapter','caddyfile')
        docker('cp',str(d/'normal'),name+':/etc/caddy/Caddyfile'); docker('start',name)
        version=docker('exec',name,'caddy','version').decode().strip()
        if not version.startswith('v2.10.2 '): raise RuntimeError('expected reviewed Caddy v2.10.2: '+version)
        print('Caddy version: '+version)
        import time
        time.sleep(1)
        if json.loads(docker("inspect",name))[0]["State"]["Running"] is not True:
            raise RuntimeError(docker("logs",name).decode())
        def matrix(maintenance):
            for host in ('fixture.local','outside.local'):
                for path in ('/health','/storage/a'):
                    for method in ('GET','POST','PUT','PATCH','DELETE'):
                        expected=202 if host=='outside.local' else (503 if maintenance and method!='GET' else (201 if path.startswith('/storage') else (200 if method=='GET' else 405)))
                        # BusyBox wget lacks arbitrary verbs; use nc to exercise every method.
                        request=method+' '+path+' HTTP/1.1\r\nHost: '+host+'\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'
                        response=docker('exec','-i',name,'nc','-w','3','127.0.0.1','8080',input=request.encode())
                        assert int(response.split()[1])==expected,(host,path,method,response)
        matrix(False)
        print('Caddy normal: 20 actual HTTP cases passed')
        # R5 regression: an independent route can validate yet lose to handle sorting.
        broken=site.replace('{\n','{\n  route {\n    @bad method POST PUT PATCH DELETE\n    respond @bad "Maintenance" 503\n  }\n',1)+rest
        (d/'broken').write_text(broken)
        docker('cp',str(d/'broken'),name+':/etc/caddy/Caddyfile')
        docker('exec',name,'caddy','validate','--config','/etc/caddy/Caddyfile','--adapter','caddyfile')
        docker('exec',name,'caddy','reload','--config','/etc/caddy/Caddyfile','--adapter','caddyfile')
        response=docker('exec','-i',name,'nc','-w','3','127.0.0.1','8080',input=b'POST /health HTTP/1.1\r\nHost: fixture.local\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
        if int(response.split()[1]) != 405: raise RuntimeError('R5 sorting negative did not reproduce')
        print('Caddy R5 negative: validate/reload passed but POST405 (not503) reproduced')
        for file,maintenance in [('gated',True),('normal',False)]:
            docker('cp',str(d/file),name+':/etc/caddy/Caddyfile')
            docker('exec',name,'caddy','validate','--config','/etc/caddy/Caddyfile','--adapter','caddyfile')
            docker('exec',name,'caddy','reload','--config','/etc/caddy/Caddyfile','--adapter','caddyfile')
            matrix(maintenance)
            print('Caddy '+file+': 20 actual HTTP cases passed')
        # Actual loopback HTTP plus actual container inspection through shipped ready.sh.
        import http.server, threading
        responses=[]; received=[]
        class Health(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                received.append(self.path)
                code,body=responses.pop(0) if len(responses)>1 else responses[0]
                self.send_response(code); self.end_headers(); self.wfile.write(body)
            def log_message(self,*args): pass
        server=http.server.HTTPServer(('127.0.0.1',0),Health)
        thread=threading.Thread(target=server.serve_forever,daemon=True); thread.start()
        good=b'{"status":"ok"}'
        ready_env=dict(os.environ,CANDIDATE=caddy,RELEASE_APP_CONTAINER=name,
                       RELEASE_HEALTH_URL='http://127.0.0.1:'+str(server.server_port)+'/health')
        ready_cmd=['bash','-c','source "$1"; die(){ echo "STOP: $*" >&2; exit 7; }; ready','fixture',str(P/'ready.sh')]
        try:
            for label,sequence,expected,requests in [
                ('transient',[(502,b''),(503,b''),(200,good)],0,3),
                ('hard401',[(401,b'')],7,1),
                ('bad200',[(200,b'{"status":"bad"}')],7,1),
                ('exhausted502',[(502,b'')],7,10)]:
                responses[:]=sequence; received.clear()
                result=subprocess.run(ready_cmd,env=ready_env,timeout=35)
                if result.returncode!=expected or len(received)!=requests: raise RuntimeError('ready result mismatch '+label)
                print('ready.sh '+label+': expected result; requests='+str(len(received)))
            responses[:]=[(200,good)]; received.clear()
            result=subprocess.run(ready_cmd,env=dict(ready_env,CANDIDATE=base),timeout=10)
            if result.returncode!=7 or received: raise RuntimeError('wrong image accepted')
            docker('stop',name)
            result=subprocess.run(ready_cmd,env=ready_env,timeout=10)
            if result.returncode!=7 or received: raise RuntimeError('stopped container accepted')
            print('ready.sh wrong image/stopped container: rejected before HTTP')
        finally:
            server.shutdown(); server.server_close(); thread.join()
        # Invoke the shipped backup.sh against a blank network-none PG.
        source=prefix+'-source'; containers.append(source)
        docker('run','-d','--name',source,'--network','none','-e','POSTGRES_HOST_AUTH_METHOD=trust',pg)
        for attempt in range(30):
            if subprocess.run(['docker','exec',source,'pg_isready','-U','postgres'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==0: break
            time.sleep(1)
        else: raise RuntimeError('blank PG not ready')
        docker('exec',source,'psql','-U','postgres','-v','ON_ERROR_STOP=1','-c',"CREATE TABLE schema_migrations(version text,checksum text); INSERT INTO schema_migrations VALUES ('fixture','synthetic');")
        harness = r'''set -Eeuo pipefail
die(){ echo "STOP: $*" >&2; exit 7; }
docker(){
 if [[ $1 == compose ]]; then
  shift 4
  if [[ $MODE == corrupt && $1 == pg_dump ]]; then printf invalid-dump; return; fi
  command docker exec "$SOURCE" "$@"
 elif [[ $1 == run ]]; then
  local id
  id=$(command docker "$@")
  echo "$id" > "$VERIFY_ID_FILE"
  echo "$id"
 else command docker "$@"; fi
}
source "$1"
'''
        for mode in ('valid','corrupt'):
            backup=d/('backup-'+mode); backup.mkdir()
            for file in ('compose.before','site.before'): (backup/file).write_text('synthetic')
            idfile=d/('restore-'+mode+'.id')
            env=dict(os.environ,SOURCE=source,MODE=mode,BACKUP=str(backup),OLD=base,CANDIDATE=json.loads(docker('image','inspect',child))[0]['Id'],
                     RELEASE_SHA=sha,RELEASE_APPROVED_SHA=sha,RELEASE_DB_USER='postgres',RELEASE_DB_NAME='postgres',RELEASE_DB_CONTAINER=source,VERIFY_ID_FILE=str(idfile))
            result=subprocess.run(['bash','-c',harness,'fixture',str(P/'backup.sh')],env=env)
            if (result.returncode==0)!=(mode=='valid'): raise RuntimeError('unexpected backup result '+mode)
            restored=idfile.read_text().strip()
            if subprocess.run(['docker','inspect',restored],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==0:
                containers.append(restored); raise RuntimeError('restore container not cleaned')
            if mode=='valid' and (backup/'source-ledger').read_bytes()!=(backup/'restored-ledger').read_bytes():
                raise RuntimeError('restored ledger mismatch')
            print('backup.sh '+mode+' snapshot: expected result and EXIT cleanup verified')
        print('PASS: real local BuildKit replacement, Caddy HTTP matrix and blank PG restore')
finally:
    for name in reversed(containers):
        subprocess.run(["docker","logs",name],stdout=sys.stdout,stderr=sys.stderr)
        subprocess.run(['docker','rm','-fv',name],stdout=subprocess.DEVNULL)
    for tag in reversed(tags):
        subprocess.run(['docker','image','rm',tag],stdout=subprocess.DEVNULL)
