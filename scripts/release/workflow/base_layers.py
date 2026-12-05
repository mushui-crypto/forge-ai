import json,sys
base=json.load(open(sys.argv[1]))[0]
candidate=json.load(open(sys.argv[2]))[0]
if base['Id'] != sys.argv[3]:
    raise SystemExit('STOP: base source ID mismatch')
layers=base['RootFS']['Layers']
if not layers or candidate['RootFS']['Layers'][:len(layers)] != layers:
    raise SystemExit('STOP: candidate did not inherit approved base layers')
if any(candidate.get(k) != base.get(k) for k in ('Os','Architecture')):
    raise SystemExit('STOP: base platform changed')
print('approved immutable base layer prefix and platform verified')
