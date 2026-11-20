"""Local-only qualification harness, not a business Worker or general command broker."""
import hashlib
import json
import os
import pwd
import re
import select
import signal
import socket
import struct
import subprocess
import sys
import time
from pathlib import Path

BASE = Path('/opt/forge-media-worker/qualification')
TASK = Path('/var/lib/forge-media-qualification/current')
CG = Path('/sys/fs/cgroup/forgemedia.slice')
DEC = CG / 'forge-media-decoder.service'
BROKER = '/run/forge-media-broker/control.sock'
CONTROL = '/run/forge-media-worker/control.sock'
PROMOTION_CONTROL = '/run/forge-media-promotion/promotion.sock'
PROMOTION_PROTOCOL = 'forge-media-promotion-v1'
MAX_MEDIA_BYTES = 50 * 1024 * 1024
INVALID = {'bad-png', 'bad-jpeg', 'truncated', 'fake-header', 'zero-width', 'wide', 'dimension-mismatch'}
BOUNDARY_ACCEPT = {'edge-max', 'pixels-max', 'bytes-max'}
BOUNDARY_REJECT = {'edge-over', 'pixels-over', 'bytes-over', 'pixels-truncated'}
EXECUTION_SECONDS = 30
CLEANUP_SECONDS = 2
MIN_MONITOR_POLL_SECONDS = 0.05
LATCH = TASK / 'isolation-latched'
# Root-operated qualification fault. No socket request can set this marker.
MONITOR_FAULT = TASK / 'monitor-read-unavailable'
PARENT_LIMITS = {'memory.max': '536870912', 'memory.swap.max': '0', 'pids.max': '96'}
DECODER_LIMITS = {'memory.max': '268435456', 'memory.swap.max': '0',
                  'memory.oom.group': '1', 'pids.max': '32'}
MODES = {'race-before', 'race-at', 'near', 'png', 'jpeg', 'timeout', 'crash', 'cancel', 'oom', 'pids'} | INVALID | BOUNDARY_ACCEPT | BOUNDARY_REJECT
FILES = ('memory.max', 'memory.swap.max', 'memory.oom.group', 'memory.current',
         'memory.peak', 'memory.events', 'pids.max', 'pids.current', 'pids.events', 'cgroup.procs')


def event(kind, **values):
    print(json.dumps({'event': kind, 'time': time.time(), **values}), flush=True)


def command(*args, timeout=4):
    return subprocess.run(args, text=True, capture_output=True, timeout=timeout, check=True).stdout.strip()


def state(timeout=4):
    out = command('systemctl', 'show', 'forge-media-decoder.service',
                  '-p', 'ActiveState', '-p', 'Result', '-p', 'ExecMainStatus', '-p', 'MainPID', '-p', 'ExecMainExitTimestampMonotonic',
                  '-p', 'ExecMainCode', '-p', 'ExecMainPID', '-p', 'ExecMainStartTimestampMonotonic',
                  '-p', 'InvocationID', '-p', 'ControlGroup', timeout=timeout)
    return dict(line.split('=', 1) for line in out.splitlines())


def snapshot(group):
    return {f: (group / f).read_text().strip() for f in FILES if (group / f).exists()}


class MonitorUnavailable(RuntimeError):
    pass


def required_resources(group, limits):
    try:
        if MONITOR_FAULT.exists():
            raise FileNotFoundError('qualification monitor read unavailable')
        resources = snapshot(group)
        for key, value in limits.items():
            if resources.get(key) != value:
                raise ValueError('missing or unexpected ' + key)
        for key in ('memory.current', 'memory.events', 'pids.current', 'pids.events', 'cgroup.procs'):
            if key not in resources:
                raise ValueError('missing ' + key)
        return resources
    except (OSError, ValueError) as error:
        raise MonitorUnavailable(str(error)) from error


def monitored_state(timeout):
    try:
        current = state(timeout=timeout)
        if current.get('ActiveState') not in ('activating', 'active', 'deactivating', 'inactive', 'failed'):
            raise ValueError('unknown decoder state')
        return current
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        raise MonitorUnavailable(str(error)) from error


def kill_owned(reason):
    # Never accept a group path from a client; never kill the shared parent slice.
    if (DEC / 'cgroup.kill').exists():
        (DEC / 'cgroup.kill').write_text('1')
        event('cgroup_kill', reason=reason, path=str(DEC))
        return True
    return False


def receive(conn, limit=65536, deadline=None):
    data = bytearray()
    while b'\n' not in data:
        if deadline is not None:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError('request header deadline')
            conn.settimeout(remaining)
        part = conn.recv(1)
        if not part:
            raise ValueError('incomplete request')
        data.extend(part)
        if len(data) > limit:
            raise ValueError('message too large')
    return json.loads(data.split(b'\n', 1)[0])


def send(conn, value):
    conn.sendall(json.dumps(value).encode() + b'\n')


def request(path, value):
    with socket.socket(socket.AF_UNIX) as conn:
        conn.settimeout(35)
        conn.connect(path)
        send(conn, value)
        return receive(conn)


def guarded_write(name, data):
    target = TASK / name
    target.write_bytes(data)
    os.chmod(target, 0o640)
    os.chown(target, 0, pwd.getpwnam('forge-media-decoder').pw_gid)


def cleanup_confirmed(group, pids, deadline, *, clock=time.monotonic):
    while clock() < deadline:
        if not group.exists() and not any(Path('/proc', str(pid)).exists() for pid in pids):
            return clock() <= deadline
        time.sleep(min(0.01, max(0, deadline - clock())))
    return False


def finish_isolation(result, observed, deadline, *, retain_latch=False):
    if cleanup_confirmed(DEC, observed, deadline):
        if not retain_latch:
            LATCH.unlink()
        return True
    result.update(status='failed', reason='isolation_cleanup_failed')
    event('isolation_cleanup_failed', path=str(DEC))
    return False


def receive_media(source, size, deadline, write, *, hash_bytes=False):
    digest = hashlib.sha256() if hash_bytes else None
    while size:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError('media transfer deadline')
        source.settimeout(remaining)
        chunk = source.recv(min(size, 65536))
        if not chunk:
            raise ValueError('incomplete media')
        write(chunk)
        if digest is not None:
            digest.update(chunk)
        size -= len(chunk)
    return digest.hexdigest() if digest is not None else None


def counter(resources, key):
    match = re.search(r'^' + key + r' (\d+)$', resources.get('memory.events', ''), re.M)
    return int(match[1]) if match else None


def same_invocation(active, terminal):
    invocation = active.get('InvocationID')
    if not invocation or terminal.get('ActiveState') not in ('inactive', 'failed'):
        return False
    terminal_id = terminal.get('InvocationID')
    if terminal_id and terminal_id != '0' * 32:
        return terminal_id == invocation
    # systemd can clear InvocationID as the unit becomes inactive. Require
    # both the original PID and its exact start timestamp for that terminal state.
    started = active.get('ExecMainStartTimestampMonotonic', '0')
    return (started.isdecimal() and int(started) > 0 and
            started == terminal.get('ExecMainStartTimestampMonotonic') and
            bool(active.get('MainPID')) and active['MainPID'] == terminal.get('ExecMainPID'))



def failure_class(result):
    reason = result.get('reason')
    unit = result.get('unitResult', {})
    unit_result = unit.get('Result')
    invocation = result.get('invocation', {})
    matched = same_invocation(invocation, unit)
    before = counter(result.get('limits', {}), 'oom_kill')
    after = counter(result.get('lastResources', {}), 'oom_kill')
    leaf_oom = before is not None and after is not None and after > before
    if reason == 'isolation_cleanup_failed':
        return 'CleanupFailed'
    if reason in ('monitor_unavailable', 'resource_pressure'):
        return 'Unknown'
    if reason == 'isolation_quarantined':
        return 'WorkerUnavailable'
    if leaf_oom or unit_result == 'oom-kill':
        if not matched or reason in ('timeout', 'cancelled', 'client_disconnected'):
            return 'Unknown'
        # The manager may observe SIGKILL before its OOM notification. A
        # verified delta in this same leaf resolves that generic signal.
        if unit_result == 'oom-kill' or (leaf_oom and unit_result == 'signal' and unit.get('ExecMainStatus') == '9'):
            return 'OOMKilled'
        return 'Unknown'
    parent_before = counter(result.get('beforeParent', {}), 'oom_kill')
    parent_after = counter(result.get('afterParent', {}), 'oom_kill')
    if unit_result == 'signal' and parent_before is not None and parent_after is not None and parent_after > parent_before:
        # The slice includes siblings. A slice delta alone cannot identify the victim.
        return 'Unknown'
    terminal_id = unit.get('InvocationID')
    if terminal_id and terminal_id != '0' * 32 and not matched:
        return 'Unknown'
    if reason in ('cancelled', 'client_disconnected'):
        return 'Cancelled'
    if reason == 'timeout' or (matched and unit_result == 'timeout'):
        if reason == 'timeout' and invocation:
            if not matched:
                return 'Unknown'
            if unit_result != 'timeout':
                killed_at = result.get('killIssuedMs')
                exited_at = result.get('mainExitMs')
                if (not result.get('killWritten') or unit_result != 'signal' or unit.get('ExecMainStatus') != '9'
                        or killed_at is None or exited_at is None or exited_at < killed_at):
                    return 'Unknown'
        return 'Timeout'
    if result.get('status') == 'succeeded' and unit_result == 'success':
        # Once idle, systemd may unload successful units entirely. The broker
        # truncated the unit's private output before start and released only that PID.
        reported_pid = next((item.get('pid') for item in result.get('output', [])
                             if item.get('event') == 'started'), None)
        if matched or (type(reported_pid) is int and str(reported_pid) == invocation.get('MainPID')):
            return 'Succeeded'
    if matched and unit_result in ('signal', 'core-dump'):
        return 'ProcessCrash'
    if reason == 'execution_failed' and not invocation:
        return 'WorkerUnavailable'
    return 'Unknown'


def promotion_evidence(task, result, status):
    unit = result.get('unitResult', {})
    invocation = result.get('invocation', {})
    event('promotion_result', role='broker', taskId=task['taskId'], status=status,
          classification=failure_class(result),
          monotonicNs=time.monotonic_ns(),
          invocationId=invocation.get('InvocationID'), terminalInvocationId=unit.get('InvocationID'),
          decoderUnitPid=invocation.get('MainPID'), terminalUnitPid=unit.get('ExecMainPID'),
          startMonotonicUs=invocation.get('ExecMainStartTimestampMonotonic'),
          terminalStartMonotonicUs=unit.get('ExecMainStartTimestampMonotonic'),
          invocationMatched=same_invocation(invocation, unit),
          decoderPid=next((item['pid'] for item in result.get('output', [])
                           if item.get('event') == 'decoder' and type(item.get('pid')) is int), None),
          cgroup=result.get('cgroup'), reason=result.get('reason'),
          unitResult=unit.get('Result'), exitCode=unit.get('ExecMainCode'), exitStatus=unit.get('ExecMainStatus'),
          exitMonotonicUs=unit.get('ExecMainExitTimestampMonotonic'),
          cleanup='confirmed' if 'cleanupConfirmedMs' in result else
          'unconfirmed' if result.get('reason') == 'isolation_cleanup_failed' else 'not-observed',
          cleanupConfirmedAfterAdmissionMs=result.get('cleanupConfirmedMs'), latch=result.get('latch'),
          cleanupStartedNs=result.get('cleanupStartedNs'), cleanupConfirmedNs=result.get('cleanupConfirmedNs'),
          inputReleasedAfterAdmissionMs=result.get('inputReleasedMs'),
          decisionAfterAdmissionMs=result.get('decisionMs'), killWritten=result.get('killWritten'),
          limits={name:result['limits'][name] for name in DECODER_LIMITS} if 'limits' in result else None,
          leafBefore=result.get('limits', {}).get('memory.events'),
          leafLast=result.get('lastResources', {}).get('memory.events'),
          parentBefore=result.get('beforeParent', {}).get('memory.events'),
          parentAfter=result.get('afterParent', {}).get('memory.events'))


def promotion_task(task, conn, broker):
    fields = {'protocol', 'taskId', 'sourceDigest', 'sha256', 'byteLength', 'mediaType'}
    if set(task) != fields or task['protocol'] != PROMOTION_PROTOCOL:
        raise ValueError('invalid promotion protocol')
    for name, pattern in (('taskId', r'[a-f0-9-]{36}'), ('sourceDigest', r'[a-f0-9]{64}'),
                          ('sha256', r'[a-f0-9]{64}')):
        if not isinstance(task[name], str) or not re.fullmatch(pattern, task[name]):
            raise ValueError('invalid promotion identity')
    if type(task['byteLength']) is not int or not 0 < task['byteLength'] <= MAX_MEDIA_BYTES:
        raise ValueError('invalid media length')
    if task['mediaType'] not in ('image/png', 'image/jpeg'):
        raise ValueError('invalid media type')
    start = time.monotonic()
    role = 'broker' if broker else 'ingress'
    event('promotion_dispatch', role=role, taskId=task['taskId'], monotonicNs=time.monotonic_ns())
    if not broker:
        with socket.socket(socket.AF_UNIX) as upstream:
            upstream.settimeout(EXECUTION_SECONDS)
            try:
                upstream.connect(BROKER)
            except OSError:
                event('promotion_upstream_unavailable', taskId=task['taskId'], classification='WorkerUnavailable')
                raise
            send(upstream, task)
            def forward(chunk):
                remaining = start + EXECUTION_SECONDS - time.monotonic()
                if remaining <= 0:
                    raise TimeoutError('media transfer deadline')
                upstream.settimeout(remaining)
                upstream.sendall(chunk)

            try:
                receive_media(conn, task['byteLength'], start + EXECUTION_SECONDS, forward)
            except (OSError, ValueError):
                # The broker can reject immediately (for example, a quarantine latch).
                # Read its bounded terminal receipt instead of masking it as a broken pipe.
                pass
            upstream.settimeout(max(0.001, start + EXECUTION_SECONDS + CLEANUP_SECONDS - time.monotonic()))
            response = receive(upstream, 2048, start + EXECUTION_SECONDS + CLEANUP_SECONDS)
            event('promotion_forwarded', taskId=task['taskId'])
            return response
    if LATCH.exists() or DEC.exists():
        promotion_evidence(task, {'reason':'isolation_quarantined', 'latch':LATCH.exists()},
                           'quarantined')
        return {**task, 'status': 'quarantined'}
    try:
        result = run_task('promotion', conn, task=task, start=start)
    finally:
        # Leave input intact for incident review if isolation cleanup is unconfirmed.
        if not LATCH.exists() and not DEC.exists():
            (TASK / 'input').unlink(missing_ok=True)
    reason = result.get('reason')
    response = {**task, 'status': 'unavailable'}
    if reason in ('isolation_quarantined', 'isolation_cleanup_failed'):
        response['status'] = 'quarantined'
    elif failure_class(result) == 'Timeout':
        response['status'] = 'timeout'
    elif reason == 'invalid_media' or result.get('unitResult', {}).get('ExecMainStatus') == '2':
        response['status'] = 'rejected'
    elif result['status'] == 'succeeded':
        decoded = next(item for item in result['output'] if item.get('event') == 'decoded')
        if decoded['mediaType'] != task['mediaType']:
            response['status'] = 'rejected'
        else:
            response.update(status='verified', width=decoded['width'], height=decoded['height'])
    result['latch'] = LATCH.exists()
    promotion_evidence(task, result, response['status'])
    return response


def run_task(mode, conn, *, task=None, start=None):
    start = time.monotonic() if start is None else start
    deadline = start + EXECUTION_SECONDS
    if LATCH.exists() or DEC.exists():
        return {'status': 'failed', 'reason': 'isolation_quarantined'}
    try:
        before_parent = required_resources(CG, PARENT_LIMITS)
        if monitored_state(max(0.001, deadline - time.monotonic()))['ActiveState'] not in ('inactive', 'failed'):
            raise MonitorUnavailable('decoder not idle')
    except MonitorUnavailable as error:
        event('monitor_unavailable', phase='preflight', detail=str(error)[:160])
        return {'status': 'failed', 'reason': 'monitor_unavailable', 'phase': 'preflight'}
    for name in ('go', 'job.json', 'input', 'result.jsonl'):
        (TASK / name).unlink(missing_ok=True)
    guarded_write('job.json', json.dumps({'mode': mode}).encode())
    if mode in {'png', 'jpeg', 'near'} | INVALID | BOUNDARY_ACCEPT | BOUNDARY_REJECT:
        fixture = 'png' if mode == 'near' else mode
        guarded_write('input', (BASE / 'fixtures' / (fixture + '.bin')).read_bytes())
    if task is not None:
        guarded_write('input', b'')
        try:
            with (TASK / 'input').open('wb') as staged:
                digest = receive_media(conn, task['byteLength'], deadline, staged.write, hash_bytes=True)
            if digest != task['sha256']:
                return {'status': 'failed', 'reason': 'invalid_media'}
            if time.monotonic() >= deadline:
                return {'status': 'failed', 'reason': 'timeout'}
        except TimeoutError:
            return {'status': 'failed', 'reason': 'timeout'}
        except (OSError, ValueError):
            return {'status': 'failed', 'reason': 'invalid_media'}
    guarded_write('result.jsonl', b'')
    result = {'mode': mode, 'status': 'failed', 'killWritten': False,
              'acceptedMonotonicMs': start * 1000, 'beforeParent': before_parent}
    observed = set()

    def stamp(name):
        result[name] = round((time.monotonic() - start) * 1000, 3)

    def remaining():
        return max(0.001, deadline - time.monotonic())

    # Persistent marker also protects a new broker if the old one dies mid-task.
    incident = None
    if task is not None:
        from admin_recovery import begin, update
        incident = begin(task)
    else:
        LATCH.touch(mode=0o600, exist_ok=False)
    forced = None
    start_uncertain = True
    try:
        command('systemctl', 'start', 'forge-media-decoder.service', timeout=remaining())
        start_uncertain = False
        stamp('decoderStartObservedMs')
        if task is not None:
            result['invocation'] = monitored_state(remaining())
            invocation = result['invocation']
            if not (re.fullmatch(r'[a-f0-9]{32}', invocation.get('InvocationID', '')) and
                    invocation.get('ControlGroup') == '/forgemedia.slice/forge-media-decoder.service' and
                    invocation.get('MainPID', '').isdigit() and int(invocation['MainPID']) > 0):
                raise MonitorUnavailable('decoder invocation identity unavailable')
        limits = required_resources(DEC, DECODER_LIMITS)
        if not (DEC / 'cgroup.kill').exists():
            raise MonitorUnavailable('cgroup.kill missing')
        result.update(limits=limits, parent=before_parent, cgroup=str(DEC))
        observed.update(int(p) for p in limits['cgroup.procs'].split())
        if incident is not None:
            update(incident, invocationId=invocation['InvocationID'], pids=sorted(observed),
                   lastStartNs=time.monotonic_ns())
            event('promotion_decoder_started', taskId=task['taskId'], monotonicNs=time.monotonic_ns(),
                  invocationId=invocation['InvocationID'], decoderUnitPid=invocation['MainPID'], cgroup=str(DEC))
        if time.monotonic() < deadline:
            guarded_write('go', b'go')
            stamp('inputReleasedMs')
        while time.monotonic() < deadline:
            budget = deadline - time.monotonic()
            if budget < MIN_MONITOR_POLL_SECONDS:
                # A new systemctl process needs a usable read budget. The
                # deadline still triggers the existing kill and terminal checks.
                time.sleep(max(0, budget))
                break
            current = monitored_state(budget)
            if time.monotonic() >= deadline:
                break
            if current['ActiveState'] in ('inactive', 'failed'):
                result['unitResult'] = current
                stamp('stopConfirmedMs')
                break
            try:
                result['lastResources'] = required_resources(DEC, DECODER_LIMITS)
            except MonitorUnavailable as error:
                # A vanished group is expected only after confirmed unit exit.
                if not DEC.exists() and not MONITOR_FAULT.exists():
                    current = monitored_state(remaining())
                    if current['ActiveState'] in ('inactive', 'failed'):
                        result['unitResult'] = current
                        stamp('stopConfirmedMs')
                        break
                raise error
            observed.update(int(p) for p in result['lastResources']['cgroup.procs'].split())
            mem = dict(line.split(':', 1) for line in Path('/proc/meminfo').read_text().splitlines())
            pressure = Path('/proc/pressure/memory').read_text().splitlines()[1]
            if int(mem['MemAvailable'].split()[0]) < 256 * 1024 or float(pressure.split('avg10=')[1].split()[0]) > 1:
                forced = 'resource_pressure'
            elif select.select([conn], [], [], 0)[0] and not conn.recv(1, socket.MSG_PEEK):
                forced = 'client_disconnected'
            elif mode in ('cancel', 'race-before', 'race-at') and time.monotonic() - start >= {
                'cancel': 0.8, 'race-before': 29.98, 'race-at': 30,
            }[mode]:
                forced = 'cancelled'
            if forced:
                break
            time.sleep(min(0.01, remaining()))
        if time.monotonic() >= deadline:
            forced = 'timeout'
    except MonitorUnavailable as error:
        forced = 'monitor_unavailable'
        event('monitor_unavailable', phase='execution', detail=str(error)[:160])
    except Exception as error:
        forced = 'timeout' if time.monotonic() >= deadline else 'execution_failed'
        event('execution_failed', detail=str(error)[:160])

    result['cleanupStartedNs'] = time.monotonic_ns()
    cleanup_deadline = min(deadline + CLEANUP_SECONDS, time.monotonic() + CLEANUP_SECONDS)
    try:
        if forced:
            result['reason'] = forced
            stamp('decisionMs')
            stamp('killIssuedMs')
            result['killWritten'] = kill_owned(forced)
            stamp('killReturnedMs')
            if time.monotonic() < cleanup_deadline:
                command('systemctl', 'stop', 'forge-media-decoder.service',
                        timeout=cleanup_deadline - time.monotonic())
            stamp('stopConfirmedMs')
            result['unitResult'] = state(timeout=max(0.001, cleanup_deadline-time.monotonic()))
        exit_us = int(result['unitResult'].get('ExecMainExitTimestampMonotonic', '0'))
        if exit_us:
            result['mainExitMs'] = round(exit_us / 1000 - result['acceptedMonotonicMs'], 3)
        raw = (TASK / 'result.jsonl').read_bytes()
        if len(raw) > 8192:
            raise RuntimeError('output too large')
        result['output'] = [json.loads(line) for line in raw.splitlines() if line]
        observed.update(o['pid'] for o in result['output'] if isinstance(o.get('pid'), int))
        result['observedPids'] = sorted(observed)
        retain_latch = forced == 'monitor_unavailable'
        verify_timeout = task is not None and forced == 'timeout'
        if start_uncertain or not finish_isolation(
                result, observed, cleanup_deadline, retain_latch=retain_latch or verify_timeout):
            result['reason'] = 'isolation_cleanup_failed'
            event('isolation_quarantined', path=str(DEC))
        else:
            result['cleanupConfirmedNs'] = time.monotonic_ns()
            stamp('cleanupConfirmedMs')
            result.update(remainingPids=[], groupPopulated='absent')
            if not forced and mode in {'png', 'jpeg', 'near', 'promotion'} | BOUNDARY_ACCEPT and result['unitResult']['Result'] == 'success' and sum(o.get('event') == 'decoded' for o in result['output']) == 1:
                result['status'] = 'succeeded'
        result['afterParent'] = snapshot(CG)
        if verify_timeout and failure_class(result) == 'Timeout':
            LATCH.unlink()
        if retain_latch or verify_timeout:
            result['isolationLatched'] = LATCH.exists()
    except Exception as error:
        result.update(status='failed', reason='isolation_cleanup_failed')
        LATCH.touch(mode=0o600, exist_ok=True)
        event('isolation_cleanup_failed', detail=str(error)[:160])
    if incident is not None and LATCH.exists():
        update(incident, pids=sorted(observed), classification=failure_class(result),
               reason=result.get('reason'), unitResult=result.get('unitResult',{}).get('Result'),
               cleanupConfirmed='cleanupConfirmedMs' in result,
               leafBefore=result.get('limits',{}).get('memory.events'),
               leafLast=result.get('lastResources',{}).get('memory.events'),
               parentBefore=result.get('beforeParent',{}).get('memory.events'),
               parentAfter=result.get('afterParent',{}).get('memory.events'))
    stamp('elapsedMs')
    return result


def dispatch_task(task, conn, broker, receipts):
    if set(task) not in ({'mode'}, {'mode', 'taskId'}) or task['mode'] not in MODES:
        raise ValueError('unsupported controlled task')
    task_id = task.get('taskId')
    if 'taskId' in task and (not isinstance(task_id, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,64}', task_id)):
        raise ValueError('invalid task ID')
    if not broker:
        return request(BROKER, task)
    if task_id is None:
        return run_task(task['mode'], conn)
    if task_id in receipts:
        mode, result = receipts[task_id]
        if mode != task['mode']:
            return {'status': 'failed', 'reason': 'task_id_conflict'}
        return {**result, 'replayed': True}
    if len(receipts) >= 128:
        return {'status': 'failed', 'reason': 'receipt_capacity'}
    receipts[task_id] = (task['mode'], {'status': 'failed', 'reason': 'task_already_admitted'})
    result = run_task(task['mode'], conn)
    receipts[task_id] = (task['mode'], result)
    return result


def server(role):
    broker = role == 'broker'
    receipts = {}
    promotion = role == 'promotion'
    api_uid = int(os.environ['FORGE_PROMOTION_API_UID']) if promotion else None
    if promotion and (api_uid <= 0 or api_uid == os.getuid()):
        raise ValueError('promotion requires a distinct non-root API UID')
    path = BROKER if broker else PROMOTION_CONTROL if promotion else CONTROL
    Path(path).unlink(missing_ok=True)
    with socket.socket(socket.AF_UNIX) as listener:
        listener.bind(path)
        os.chmod(path, 0o660 if broker or promotion else 0o600)
        if broker:
            os.chown(path, 0, pwd.getpwnam('forge-media-worker').pw_gid)
        listener.listen(1)
        event('ready', role=role, uid=os.getuid(), cgroup=Path('/proc/self/cgroup').read_text().strip())
        while True:
            conn, _ = listener.accept()
            with conn:
                conn.settimeout(35)
                try:
                    pid, uid, _ = struct.unpack('3i', conn.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
                    allowed = (pwd.getpwnam('forge-media-worker').pw_uid,) if broker else (api_uid,) if promotion else (0, os.getuid())
                    if broker and uid == 0:
                        from admin_recovery import admin
                        send(conn, admin(receive(conn, 1024, time.monotonic()+4), conn, pid, uid))
                        continue
                    if uid not in allowed:
                        raise PermissionError('peer denied')
                    task = receive(conn, 1024, time.monotonic() + EXECUTION_SECONDS)
                    if promotion or (broker and task.get('protocol') == PROMOTION_PROTOCOL):
                        if broker and os.environ.get('FORGE_PROMOTION_ENABLED') != '1':
                            raise PermissionError('promotion disabled')
                        send(conn, promotion_task(task, conn, broker))
                        continue
                    if task == {'mode': 'status'} and not broker:
                        send(conn, {'status': 'idle', 'uid': os.getuid(), 'groups': os.getgroups(),
                                    'cgroup': Path('/proc/self/cgroup').read_text().strip()})
                        continue
                    event('task_request')
                    result = dispatch_task(task, conn, broker, receipts)
                    event('task_result', mode=task['mode'], status=result['status'])
                    send(conn, result)
                except Exception as error:
                    event('task_failure', errorType=type(error).__name__, detail=str(error)[:160])
                    try:
                        send(conn, {'status': 'failed', 'reason': type(error).__name__})
                    except OSError:
                        pass


if __name__ == '__main__':
    role = sys.argv[1]
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    try:
        server(role)
    finally:
        if role == 'broker':
            kill_owned('broker_shutdown')
