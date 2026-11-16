"""Root administration over the existing serial broker. No service start or reset."""
import argparse
import hashlib
import json
import os
import re
import select
import socket
import stat
import syslog
import time
import uuid
from pathlib import Path

import runtime

BOOT = Path('/proc/sys/kernel/random/boot_id')
DECODER_UNIT = 'forge-media-decoder.service'
BROKER_UNIT = 'forge-media-broker.service'
INGRESS_ENV = Path('/etc/forge-media-worker/promotion.env')
SAFE = 'Safe to Recover'
UNSAFE = 'Unsafe to Recover'
UNKNOWN = 'Unable to Verify'


def durable(path, value):
    temporary = path.with_name('.recovery-' + uuid.uuid4().hex)
    try:
        fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, 'w') as stream:
            json.dump(value, stream)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
        sync_directory()
    finally:
        temporary.unlink(missing_ok=True)


def sync_directory():
    fd = os.open(runtime.TASK, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def configured_api_uid():
    info = INGRESS_ENV.stat(follow_symlinks=False)
    if not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o022 or info.st_size > 4096:
        raise ValueError('invalid ingress identity configuration')
    values = re.findall(r'^FORGE_PROMOTION_API_UID=([1-9][0-9]*)$', INGRESS_ENV.read_text(), re.M)
    if len(values) != 1 or int(values[0]) >= 2**32-1:
        raise ValueError('ingress API UID unavailable')
    return int(values[0])


def begin(task):
    incident = {'faultId': uuid.uuid4().hex, 'taskId': task['taskId'], 'bootId': BOOT.read_text().strip(),
                'lastStartNs': time.monotonic_ns(), 'pids': []}
    try:
        incident['apiUid'] = configured_api_uid()
    except (OSError, ValueError):
        # Keep older installations fail-closed for administrative recovery.
        incident['apiUid'] = None
    durable(runtime.LATCH, incident)
    return incident


def update(incident, **values):
    incident.update(values)
    durable(runtime.LATCH, incident)


def properties(unit, *keys):
    output = runtime.command('systemctl', 'show', unit, *(arg for key in keys for arg in ('-p', key)), timeout=1)
    result = dict(line.split('=', 1) for line in output.splitlines())
    if set(result) != set(keys):
        raise ValueError('missing systemd properties')
    return result


def processes_for_uid(uid):
    result = []
    for entry in Path('/proc').iterdir():
        if not entry.name.isdecimal():
            continue
        try:
            # Any process under this dedicated real/effective/saved UID is unsafe.
            data = (entry / 'status').read_text()
        except (FileNotFoundError, ProcessLookupError):
            continue
        match = re.search(r'^Uid:\s+(\d+\s+\d+\s+\d+\s+\d+)', data, re.M)
        if not match:
            raise ValueError('process UID evidence unavailable')
        if uid in map(int, match[1].split()):
            result.append(int(entry.name))
    return sorted(result)


def inspect():
    record = {'broker': 'active', 'latch': runtime.LATCH.exists()}
    def outcome(status, reason):
        return {**record, 'status': status, 'reason': reason}

    try:
        broker = properties(BROKER_UNIT, 'ActiveState', 'MainPID')
        if broker != {'ActiveState': 'active', 'MainPID': str(os.getpid())}:
            return outcome(UNKNOWN, 'broker identity unavailable')
        decoder = properties(DECODER_UNIT, 'ActiveState', 'MainPID', 'Result', 'StartLimitIntervalUSec',
                             'StartLimitBurst', 'ExecMainStartTimestampMonotonic', 'StateChangeTimestampMonotonic')
        jobs = runtime.command('systemctl', 'list-jobs', '--no-legend', '--plain', timeout=1)
        record.update(decoder=decoder, groupPresent=runtime.DEC.exists(), pids=processes_for_uid(runtime.pwd.getpwnam('forge-media-decoder').pw_uid),
                      pendingJob=any(DECODER_UNIT in line.split() for line in jobs.splitlines()))
        if (decoder['ActiveState'] not in ('inactive', 'failed') or decoder['MainPID'] != '0' or
                record['groupPresent'] or record['pids'] or record['pendingJob']):
            return outcome(UNSAFE, 'decoder or residual process is present')
        runtime.required_resources(runtime.CG, runtime.PARENT_LIMITS)
        record['monitor'] = 'available'
        if not record['latch']:
            return outcome(UNSAFE, 'no recovery latch')
        info = runtime.LATCH.stat(follow_symlinks=False)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_size > 8192 or info.st_mode & 0o077:
            return outcome(UNKNOWN, 'invalid incident file')
        incident = json.loads(runtime.LATCH.read_text())
        if incident['bootId'] != BOOT.read_text().strip() or not re.fullmatch('[a-f0-9]{32}', incident['faultId']):
            return outcome(UNKNOWN, 'incident boot or identity unavailable')
        record.update(faultId=incident['faultId'], incident=incident)
        known_pids = incident['pids']
        if not isinstance(known_pids,list) or any(type(pid) is not int or pid <= 0 for pid in known_pids):
            return outcome(UNKNOWN, 'invalid incident PID evidence')
        # PID reuse deliberately fails closed for previously observed processes.
        if any(Path('/proc',str(pid)).exists() for pid in known_pids):
            return outcome(UNSAFE, 'recorded PID still exists')
        interval = re.fullmatch(r'(\d+)(us|ms|s|min|h)', decoder['StartLimitIntervalUSec'])
        if not interval or not int(interval[1]) or not int(decoder['StartLimitBurst']):
            return outcome(UNKNOWN, 'unsupported start-limit configuration')
        scale = {'us':1000,'ms':10**6,'s':10**9,'min':60*10**9,'h':3600*10**9}
        anchor = max(incident['lastStartNs'], int(decoder['ExecMainStartTimestampMonotonic'])*1000,
                     int(decoder['StateChangeTimestampMonotonic'])*1000)
        record['startBudgetAfterNs'] = anchor + int(interval[1])*scale[interval[2]]
        if time.monotonic_ns() <= record['startBudgetAfterNs']:
            return outcome(UNSAFE, 'start-limit interval has not elapsed')
        api_uid = configured_api_uid()
        if incident.get('apiUid') != api_uid:
            return outcome(UNKNOWN, 'incident API UID does not match current ingress configuration')
        api_pids = processes_for_uid(api_uid)
        record.update(apiUid=api_uid, apiPids=api_pids)
        if api_pids:
            return outcome(UNSAFE, 'stop and drain the dedicated Promotion API before recovery')
        return outcome(SAFE, 'serialized admission, incident evidence and API quiescence verified')
    except (OSError, ValueError, KeyError, TypeError, runtime.MonitorUnavailable, runtime.subprocess.SubprocessError):
        return outcome(UNKNOWN, 'monitor or incident evidence unavailable')


def admin(task, conn, pid, uid):
    action = task.get('admin')
    fields = {'admin','expiresNs'}
    if action=='recover':
        fields.add('confirm')
    valid = (uid == 0 and action in ('inspect','recover') and set(task) == fields
             and (action!='recover' or task['confirm'] is True)
             and type(task['expiresNs']) is int and 0 < task['expiresNs']-time.monotonic_ns() <= 5*10**9)
    if not valid:
        raise PermissionError('invalid administration request')
    result = inspect()
    if action == 'inspect':
        return result
    entry = {'time':time.time(), 'bootId':BOOT.read_text().strip(), 'instance':socket.gethostname(),
             'actorUid':uid, 'actorPid':pid, 'before':result, 'faultId':result.get('faultId')}
    if result['status'] != SAFE:
        runtime.event('admin_recovery', **entry, outcome='refused', after={'latch':runtime.LATCH.exists()})
        return result
    incident = result['incident']
    archive = runtime.TASK / ('recovered-' + incident['faultId'] + '.json')
    if archive.exists() or time.monotonic_ns() >= task['expiresNs'] or select.select([conn],[],[],0)[0]:
        runtime.event('admin_recovery', **entry, outcome='refused', after={'latch':True})
        return {**result,'status':UNSAFE,'reason':'request expired, disconnected or already audited'}
    # The durable audit is prepared before the atomic rename. Its matching archive
    # is the commit record, even if the broker dies before acknowledging the CLI.
    audit = runtime.TASK / ('recovery-audit-' + incident['faultId'] + '.json')
    raw = runtime.LATCH.read_bytes()
    durable(audit,{**entry, 'outcome':'recover_if_archive_present','after':{'latch':False},
                   'archiveSha256':hashlib.sha256(raw).hexdigest()})
    if time.monotonic_ns() >= task['expiresNs'] or select.select([conn],[],[],0)[0]:
        runtime.event('admin_recovery', **entry, outcome='refused', after={'latch':True})
        return {**result,'status':UNSAFE,'reason':'request expired or disconnected'}
    try:
        os.rename(runtime.LATCH,archive)
        sync_directory()
        if runtime.LATCH.exists() or archive.read_bytes()!=raw:
            raise OSError('recovery verification failed')
    except OSError:
        if not runtime.LATCH.exists() and archive.exists():
            os.rename(archive,runtime.LATCH)
            sync_directory()
        runtime.event('admin_recovery', **entry, outcome='verification_failed', after={'latch':runtime.LATCH.exists()})
        return {**result,'status':UNKNOWN,'reason':'could not verify recovery commit'}
    runtime.event('admin_recovery', **entry, outcome='recovered', after={'latch':False})
    return {**result,'status':'Recovered','latch':False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=('inspect','recover'))
    parser.add_argument('--confirm',action='store_true')
    args = parser.parse_args()
    if os.geteuid()!=0 or (args.action=='recover' and not args.confirm):
        parser.error('root is required; recover also requires --confirm')
    local_refusal = False
    if runtime.DEC.exists():
        local_refusal = True
        result = {'status':UNSAFE,'reason':'decoder cgroup exists'}
    else:
        try:
            with socket.socket(socket.AF_UNIX) as conn:
                conn.settimeout(5)
                conn.connect(runtime.BROKER)
                message = {'admin':args.action,'expiresNs':time.monotonic_ns()+4*10**9}
                if args.action=='recover':
                    message['confirm'] = True
                runtime.send(conn,message)
                result=runtime.receive(conn,16384)
        except (OSError, ValueError):
            local_refusal = True
            result={'status':UNKNOWN,'reason':'broker unavailable or busy; inspect before retrying'}
    if args.action=='recover' and local_refusal:
        syslog.openlog('forge-worker-admin')
        syslog.syslog(syslog.LOG_NOTICE,json.dumps({'event':'admin_recovery','time':time.time(),
            'instance':socket.gethostname(),'actorUid':os.geteuid(),'actorPid':os.getpid(),
            'outcome':'not_confirmed','assessment':result}))
    print(json.dumps(result))
    return 0 if result.get('status') in (SAFE,'Recovered') or (args.action=='inspect' and result.get('reason')=='no recovery latch') else 1


if __name__ == '__main__':
    raise SystemExit(main())
