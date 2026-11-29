import os
import hashlib, json, pathlib, sys, tarfile
expected = json.loads(pathlib.Path(os.environ['RELEASE_ARCHIVE_MANIFEST']).read_text())
with tarfile.open(sys.argv[1], 'r:gz') as archive:
    members = archive.getmembers()
    if len(members) != len(expected) or {m.name for m in members} != set(expected):
        raise SystemExit('STOP: archive path set mismatch')
    for member in members:
        if not member.isfile() or pathlib.PurePosixPath(member.name).is_absolute() or '..' in pathlib.PurePosixPath(member.name).parts:
            raise SystemExit('STOP: unexpected archive entry type/path')
        if hashlib.sha256(archive.extractfile(member).read()).hexdigest() != expected[member.name]:
            raise SystemExit('STOP: archive content mismatch')
print('complete archive paths and hashes verified')
