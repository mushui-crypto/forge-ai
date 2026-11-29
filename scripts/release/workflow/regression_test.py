import hashlib, json, os, pathlib, subprocess, tempfile, unittest
P = pathlib.Path(__file__).resolve().parent
class Regression(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.d = pathlib.Path(self.tmp.name)
        self.env = dict(os.environ, RELEASE_SHA='a'*40, RELEASE_OLD_TAG='fixture:old')
    def tearDown(self): self.tmp.cleanup()
    def runpy(self, name, *args, ok=True):
        r = subprocess.run(['python3',str(P/name),*map(str,args)],env=self.env,capture_output=True)
        self.assertEqual(r.returncode == 0, ok, r.stderr.decode())
    def test_gate_preserves_sites_and_orders_handlers(self):
        original = 'fixture.local {\n  handle {\n    respond 200\n  }\n}\n'
        site = self.d/'site'; reviewed = self.d/'reviewed'; out = self.d/'out'
        reviewed.write_text(original); site.write_text('before.local { respond 202 }\n'+original+'after.local { respond 202 }\n')
        self.env['RELEASE_CADDY_ORIGINAL']=str(reviewed)
        self.runpy('config.py','gate',site,out)
        result=out.read_text()
        self.assertLess(result.index('respond @release_writes'),result.index('  handle'))
        self.assertIn('before.local { respond 202 }\n',result)
        self.assertIn('after.local { respond 202 }\n',result)
        self.runpy('config.py','gate',out,site,ok=False)
    def test_complete_provenance_rejects_old_copy_and_appledouble(self):
        expected={}
        for name in ['dist/a','src/a','server/a']:
            f=self.d/name; f.parent.mkdir(exist_ok=True); f.write_bytes(b'new')
            expected[name]=hashlib.sha256(b'new').hexdigest()
        manifest=self.d/'manifest'; manifest.write_text(json.dumps(expected))
        self.env['RELEASE_PROVENANCE']=str(manifest)
        self.runpy('provenance.py',self.d)
        stale=self.d/'dist/old'; stale.write_bytes(b'old')
        self.runpy('provenance.py',self.d,ok=False)
        stale.unlink(); (self.d/'src/._a').write_bytes(b'metadata')
        self.runpy('provenance.py',self.d,ok=False)
    def test_dockerfile_fixed_delete_scope_and_unknown_user(self):
        source=self.d/'Dockerfile'; identity=self.d/'identity'; out=self.d/'out'
        source.write_text('FROM fixture:old\nCOPY --chown=node:node dist/ /app/dist/\nCOPY --chown=node:node src/ /app/src/\nCOPY --chown=node:node server/ /app/server/\nLABEL org.opencontainers.image.revision="'+ 'a'*40 +'"\n')
        identity.write_text(json.dumps([{'Config':{'User':'1000'}}]))
        self.runpy('dockerfile.py',source,identity,'fixture:base',out)
        self.assertIn('RUN rm -rf -- /app/dist /app/src /app/server\nUSER 1000',out.read_text())
        identity.write_text(json.dumps([{'Config':{'User':'0'}}]))
        self.runpy('dockerfile.py',source,identity,'fixture:base',out,ok=False)
    def test_ready_transient_and_hard_failures(self):
        script='''source "$1"
die(){ exit 7; }
docker(){ if [[ $* == *State.Running* ]]; then echo true; else echo "$CANDIDATE"; fi; }
sleep(){ :; }
curl(){
 n=$(cat "$COUNT"); echo $((n+1)) > "$COUNT"
 local out
 while (($#)); do if [[ $1 == -o ]]; then out=$2; shift; fi; shift; done
 echo '{"status":"ok"}' > "$out"
 if [[ $MODE == transient && $n == 0 ]]; then echo 502
 elif [[ $MODE == hard ]]; then echo 401
 elif [[ $MODE == stuck ]]; then echo 502
 else echo 200; fi
}
ready
'''
        count=self.d/'count'
        for mode,want,n in [('transient',0,2),('hard',7,1),('stuck',7,10)]:
            count.write_text('0')
            env=dict(self.env,COUNT=str(count),MODE=mode,CANDIDATE='sha256:'+'a'*64,RELEASE_APP_CONTAINER='fixture',RELEASE_HEALTH_URL='http://fixture')
            r=subprocess.run(['bash','-c',script,'test',str(P/'ready.sh')],env=env)
            self.assertEqual(r.returncode,want); self.assertEqual(int(count.read_text()),n)
if __name__ == '__main__': unittest.main()
