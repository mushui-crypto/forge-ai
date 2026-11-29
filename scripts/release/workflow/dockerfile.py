import os
import json,pathlib,sys
source,identity,tag,target=sys.argv[1:]
base=json.load(open(identity))[0]
if base['Config']['User'] != '1000':
    raise SystemExit('STOP: reviewed base runtime user changed')
lines=pathlib.Path(source).read_text().splitlines()
expected=[
 'FROM '+os.environ['RELEASE_OLD_TAG'],
 'COPY --chown=node:node dist/ /app/dist/',
 'COPY --chown=node:node src/ /app/src/',
 'COPY --chown=node:node server/ /app/server/',
 'LABEL org.opencontainers.image.revision="'+os.environ['RELEASE_SHA']+'"',
]
if lines != expected:
    raise SystemExit('STOP: unexpected release Dockerfile')
pathlib.Path(target).write_text('\n'.join([
 'FROM '+tag,
 'USER 0',
 'RUN rm -rf -- /app/dist /app/src /app/server',
 'USER 1000',
 *lines[1:]
])+'\n')
