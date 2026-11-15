"""Vultr serial boundary regression, with a queued duplicate of one task."""
import json
import socket
import time
from pathlib import Path

from runtime import CONTROL, BROKER, CG, DEC, TASK, command, receive, send, request, snapshot
from verify import EVIDENCE, health, unchanged, wait_ready, normal_result

proof = {'status': 'Fail', 'cases': {}}
units = ('forge-media-worker', 'forge-media-broker', 'forge-media-decoder', 'forgemedia.slice')
baseline = health()
proof['before'] = baseline


def guarded_health():
    unchanged(baseline, health())


def connect(task):
    conn = socket.socket(socket.AF_UNIX)
    conn.settimeout(35)
    conn.connect(CONTROL)
    send(conn, task)
    return conn


def wait_until(deadline):
    while time.monotonic() < deadline:
        guarded_health()
        time.sleep(min(0.3, max(0, deadline-time.monotonic())))


def check(result):
    assert result['status'] == 'failed' and result['killWritten'], result
    assert result['remainingPids'] == [] and not DEC.exists(), result
    assert result['cleanupConfirmedMs'] <= 32000
    assert result['cleanupConfirmedMs'] - result['killIssuedMs'] <= 2000
    assert not any(item['event'] == 'decoded' for item in result['output'])


try:
    assert all(command('systemctl', 'show', unit, '-p', 'ActiveState', '--value') == 'inactive' for unit in units)
    assert not (TASK/'isolation-latched').exists()
    command('systemctl', 'start', units[0])
    wait_ready()
    for mode in ('race-before', 'race-at'):
        task = {'mode': mode, 'taskId': 'od03-' + mode}
        with connect(task) as first:
            started = time.monotonic()
            wait_until(started + 28)
            with connect(task) as duplicate:
                wait_until(started + 30.3)
                result = receive(first)
                replay = receive(duplicate)
        proof['cases'][mode] = {'first': result, 'duplicate': replay}
        check(result)
        assert replay == {**result, 'replayed': True}
        assert request(CONTROL, {**task, 'mode': 'png'})['reason'] == 'task_id_conflict'
        assert result['reason'] in ('cancelled', 'timeout')
        if mode == 'race-at':
            assert result['reason'] == 'timeout'
        guarded_health()
    recovery = request(CONTROL, {'mode': 'png'})
    normal_result(recovery, 'png')
    proof['cases']['recovery'] = recovery
    # Kill the broker without running its shutdown handler while two decoder
    # processes are live. PID 1 must enforce the limit independently.
    with connect({'mode': 'timeout'}) as pending:
        start = time.monotonic()
        while time.monotonic() < start + 5:
            guarded_health()
            if DEC.exists() and len((DEC/'cgroup.procs').read_text().split()) >= 2:
                break
            time.sleep(0.03)
        else:
            raise AssertionError('decoder descendant did not start')
        limits = snapshot(DEC)
        assert limits['memory.max'] == '268435456' and limits['pids.max'] == '32'
        assert limits['memory.swap.max'] == '0' and (TASK/'isolation-latched').exists()
        command('systemctl','kill','--kill-whom=main','--signal=SIGKILL',units[1])
        while DEC.exists() and time.monotonic() < start + 32:
            guarded_health()
            time.sleep(0.02)
        elapsed = (time.monotonic()-start)*1000
        props = command('systemctl','show',units[2],'-p','Result','-p','ExecMainStatus',
                        '-p','ExecMainStartTimestampMonotonic','-p','ExecMainExitTimestampMonotonic')
        proof['cases']['systemd'] = {'limits': limits, 'properties': props, 'cleanupObservedMs': elapsed}
        assert 'Result=timeout' in props and 'ExecMainStatus=9' in props
        assert elapsed <= 32000 and not DEC.exists()
        assert not any(Path('/proc', pid).exists() for pid in limits['cgroup.procs'].split())
        assert not any(json.loads(line)['event'] == 'decoded' for line in (TASK/'result.jsonl').read_text().splitlines())
        assert (TASK/'isolation-latched').exists()
    command('systemctl','start',units[0])
    wait_ready()
    for _ in range(100):
        if Path(BROKER).is_socket():
            break
        time.sleep(0.03)
    else:
        raise AssertionError('broker socket not ready')
    proof['cases']['quarantine'] = request(CONTROL, {'mode':'png'})
    assert proof['cases']['quarantine']['reason'] == 'isolation_quarantined'
    assert not DEC.exists()
    # Operator acknowledgement after PID 1 cleanup and admission rejection.
    command('systemctl','stop',*units)
    assert not CG.exists()
    (TASK/'isolation-latched').unlink()
    guarded_health()
    proof['status'] = 'Pass'
except BaseException as error:
    proof['error'] = repr(error)
    raise
finally:
    command('systemctl','stop',*units,timeout=8)
    proof['stopped'] = not CG.exists()
    proof['after'] = health()
    (EVIDENCE/'od03-deadline-followup.json').write_text(json.dumps(proof,indent=2)+'\n')
