"""Run only in the dedicated, idle Linux qualification environment."""
import json
import socket
import time
from pathlib import Path

from runtime import BROKER, CG, CONTROL, DEC, LATCH, MONITOR_FAULT, command, receive, request, send, snapshot
from verify import fingerprint, health, normal_result, unchanged, wait_ready

WORKER = 'forge-media-worker.service'
BROKER_UNIT = 'forge-media-broker.service'
DECODER = 'forge-media-decoder.service'
UNITS = (DECODER, WORKER, BROKER_UNIT, 'forgemedia.slice')


def stamp():
    return {'unixNs': time.time_ns(), 'monotonicNs': time.monotonic_ns()}


def state(unit):
    return command('systemctl', 'show', unit, '-p', 'ActiveState', '-p', 'MainPID',
                   '-p', 'InvocationID', '-p', 'ExecMainStartTimestampMonotonic',
                   '-p', 'ExecMainExitTimestampMonotonic', '-p', 'NRestarts')


def stop():
    command('systemctl', 'stop', *UNITS, timeout=8)
    states = {unit: state(unit) for unit in UNITS}
    assert not CG.exists() and not Path(CONTROL).exists() and not Path(BROKER).exists(), states
    assert all('ActiveState=inactive' in value or 'ActiveState=failed' in value
               for value in states.values()), states
    return states


def run():
    proof = {'status': 'Not Verified', 'start': stamp(), 'source': fingerprint(),
             'environment': command('uname', '-srmo'), 'cases': {}}
    cases = proof['cases']
    owned = False
    try:
        assert not any(path.exists() for path in (CG, LATCH, MONITOR_FAULT))
        assert all('ActiveState=inactive' in state(unit) for unit in UNITS)
        proof['before'] = health()
        owned = True
        command('systemctl', 'start', WORKER)
        wait_ready()
        pre = cases['preflight'] = {'unitBefore': state(DECODER)}
        MONITOR_FAULT.touch(mode=0o600, exist_ok=False)
        pre['injectedAt'] = stamp()
        pre['result'] = request(CONTROL, {'mode': 'png'})
        pre.update(resultAt=stamp(), unitAfter=state(DECODER), decoderGroupExists=DEC.exists())
        assert pre['result'] == {'status': 'failed', 'reason': 'monitor_unavailable',
                                 'phase': 'preflight'}, pre
        assert pre['unitBefore'] == pre['unitAfter'] and not DEC.exists() and not LATCH.exists(), pre
        pre['status'] = 'Pass'
        MONITOR_FAULT.unlink()

        case = cases['running'] = {}
        with socket.socket(socket.AF_UNIX) as conn:
            conn.settimeout(35)
            conn.connect(CONTROL)
            send(conn, {'mode': 'timeout'})
            end = time.monotonic() + 5
            while time.monotonic() < end:
                resources = snapshot(DEC) if DEC.exists() else {}
                if len(resources.get('cgroup.procs', '').split()) >= 2:
                    break
                time.sleep(0.02)
            else:
                raise RuntimeError('active decoder and child not observed')
            case['beforeFault'] = {'at': stamp(), 'limits': resources, 'latched': LATCH.exists()}
            MONITOR_FAULT.touch(mode=0o600, exist_ok=False)
            case['injectedAt'] = stamp()
            result = case['result'] = receive(conn)
            case['resultAt'] = stamp()
        assert result['status'] == 'failed' and result['reason'] == 'monitor_unavailable', result
        assert result['killWritten'] and result['isolationLatched'] and LATCH.exists(), result
        assert result['groupPopulated'] == 'absent' and not DEC.exists(), result
        assert result['cleanupConfirmedMs'] <= 32000, result
        assert result['cleanupConfirmedMs'] - result['killIssuedMs'] <= 2000, result
        assert not any(item['event'] == 'decoded' for item in result['output']), result
        pids = set(map(int, resources['cgroup.procs'].split())) | set(result['observedPids'])
        case['observedPids'] = sorted(pids)
        case['remainingPids'] = sorted(pid for pid in pids if Path('/proc', str(pid)).exists())
        assert not case['remainingPids'], case
        case['rejectedWhileFaulted'] = request(CONTROL, {'mode': 'png'})
        MONITOR_FAULT.unlink()
        case['rejectedAfterMonitorRestored'] = request(CONTROL, {'mode': 'png'})
        for key in ('rejectedWhileFaulted', 'rejectedAfterMonitorRestored'):
            assert case[key] == {'status': 'failed', 'reason': 'isolation_quarantined'}, case
        case['stoppedBeforeRelease'] = stop()
        assert LATCH.exists() and not any(Path('/proc', str(pid)).exists() for pid in pids)
        LATCH.unlink()
        case['manualReleaseAt'] = stamp()
        command('systemctl', 'start', WORKER)
        wait_ready()
        case['recovery'] = request(CONTROL, {'mode': 'png'})
        normal_result(case['recovery'], 'png')
        case['status'] = proof['status'] = 'Pass'
    except AssertionError as error:
        proof.update(status='Fail' if owned else 'Not Verified', error=repr(error))
    except Exception as error:
        proof.update(status='Not Verified', error=repr(error))
    finally:
        if owned:
            try:
                proof['stopped'] = stop()
                MONITOR_FAULT.unlink(missing_ok=True)
                proof['isolationLatched'] = LATCH.exists()
                proof['sliceExists'] = CG.exists()
                proof['after'] = health()
                unchanged(proof['before'], proof['after'])
                assert not LATCH.exists(), 'isolation latch requires manual review'
            except Exception as error:
                proof.update(status='Fail', cleanupError=repr(error))
            proof['journal'] = command('journalctl', '--no-pager', '-o', 'short-iso-precise',
                                       '--since', '@' + str(proof['start']['unixNs'] // 10**9),
                                       '-u', WORKER, '-u', BROKER_UNIT, '-u', DECODER)
        proof['end'] = stamp()
        print(json.dumps(proof, indent=2))
    return 0 if proof['status'] == 'Pass' else 1


if __name__ == '__main__':
    raise SystemExit(run())
