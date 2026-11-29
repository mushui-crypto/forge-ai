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
        # Real Caddy requests inside a network-none container: no host port required.
        site='http://fixture.local:8080 {\n  @storage path /storage /storage/*\n  handle @storage {\n    reverse_proxy 127.0.0.1:8082\n  }\n  handle {\n    reverse_proxy 127.0.0.1:8081\n  }\n}\n'
        rest='http://:8081 {\n @read method GET\n respond @read 200\n respond 405\n}\nhttp://:8082 { respond 201 }\nhttp://outside.local:8080 { respond 202 }\n'
        (d/'site').write_text(site); (d/'normal').write_text(site+rest)
        subprocess.run(['python3',str(P/'config.py'),'gate',str(d/'normal'),str(d/'gated')],env=dict(os.environ,RELEASE_CADDY_ORIGINAL=str(d/'site')),check=True)
        name=prefix+'-caddy'; containers.append(name)
        docker('create','--name',name,'--network','none',caddy,'caddy','run','--config','/etc/caddy/Caddyfile','--adapter','caddyfile')
        docker('cp',str(d/'normal'),name+':/etc/caddy/Caddyfile'); docker('start',name)
        import time
        time.sleep(1)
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
        for file,maintenance in [('gated',True),('normal',False)]:
            docker('cp',str(d/file),name+':/etc/caddy/Caddyfile')
            docker('exec',name,'caddy','validate','--config','/etc/caddy/Caddyfile','--adapter','caddyfile')
            docker('exec',name,'caddy','reload','--config','/etc/caddy/Caddyfile','--adapter','caddyfile')
            matrix(maintenance)
        # Blank isolated PG: real dump/restore and ledger, never a production DB.
        for suffix in ('source','restore'):
            name=prefix+'-'+suffix; containers.append(name)
            docker('run','-d','--name',name,'--network','none','-e','POSTGRES_HOST_AUTH_METHOD=trust',pg)
            for attempt in range(30):
                if subprocess.run(['docker','exec',name,'pg_isready','-U','postgres'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==0: break
                time.sleep(1)
            else: raise RuntimeError('blank PG not ready')
        source,restore=prefix+'-source',prefix+'-restore'
        docker('exec',source,'psql','-U','postgres','-v','ON_ERROR_STOP=1','-c',"CREATE TABLE schema_migrations(version text,checksum text); INSERT INTO schema_migrations VALUES ('fixture','synthetic');")
        dump=docker('exec',source,'pg_dump','-U','postgres','-Fc')
        docker('exec','-i',restore,'pg_restore','-U','postgres','-d','postgres','--exit-on-error','--no-owner','--no-acl',input=dump)
        def ledger(name): return docker('exec',name,'psql','-U','postgres','-At','-c','SELECT version,checksum FROM schema_migrations ORDER BY version')
        assert ledger(source)==ledger(restore)
        print('PASS: real local BuildKit replacement, Caddy HTTP matrix and blank PG restore')
finally:
    for name in reversed(containers):
        subprocess.run(['docker','rm','-fv',name],stdout=subprocess.DEVNULL)
    for tag in reversed(tags):
        subprocess.run(['docker','image','rm',tag],stdout=subprocess.DEVNULL)
