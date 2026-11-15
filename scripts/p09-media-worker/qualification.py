"""Serial, operator-run qualification for the dedicated Vultr decoder only."""
import json
import os
import signal
import time
from pathlib import Path

from runtime import CG, DEC, CONTROL, INVALID, command
from verify import EVIDENCE, health, unchanged, wait_ready, run_guarded, normal_result, fingerprint


def counters(result, file, key):
    def value(snapshot):
        return int(dict(line.split() for line in snapshot[file].splitlines())[key])
    return value(result['afterParent']) - value(result['beforeParent'])


def failed(result):
    assert result['status'] == 'failed', result
    assert not result['remainingPids'], result
    assert result['groupPopulated'] == 'absent' or 'populated 0' in result['groupPopulated']
    assert not any(o['event'] == 'decoded' for o in result['output']), result


def run():
    assert os.getuid() == 0
    EVIDENCE.mkdir(mode=0o700, exist_ok=True)
    proof = {'status': 'failed', 'source': fingerprint(), 'tests': {}, 'samples': []}
    path = EVIDENCE / 'qualification.json'
    try:
        baseline = health()
        proof['before'] = baseline
        for unit in ('forge-media-worker', 'forge-media-broker', 'forge-media-decoder'):
            assert command('systemctl', 'show', unit, '-p', 'ActiveState', '--value') == 'inactive'
        assert not DEC.exists()
        command('systemctl', 'start', 'forge-media-worker')
        proof['identity'] = wait_ready()
        worker = command('systemctl', 'show', 'forge-media-worker', '-p', 'MainPID', '--value')

        def task(mode):
            start = time.monotonic()
            result = run_guarded(mode, baseline, proof['samples'])
            result['clientObservedMs'] = round((time.monotonic()-start)*1000, 3)
            assert command('systemctl', 'show', 'forge-media-worker', '-p', 'MainPID', '--value') == worker
            return result

        def recover(entry):
            entry['recovery'] = task('png')
            normal_result(entry['recovery'], 'png')
            entry['status'] = 'Pass'

        proof['preflightDecode'] = task('png')
        normal_result(proof['preflightDecode'], 'png')
        cases = [('T01', 'oom', 'Kernel OOM kills decoder group'),
                 ('T02', 'pids', 'Fork rejected with EAGAIN at decoder task limit')]
        cases += [('T03', mode, 'Original decoder rejects synthetic invalid input') for mode in sorted(INVALID)]
        cases += [('T03', 'crash', 'Decoder exit 17 cleans its descendant'),
                  ('T04', 'timeout', 'Ten second deadline and whole-group termination')]
        for test, mode, expected in cases:
            entry = {'id': test, 'input': mode, 'expected': expected, 'status': 'Fail'}
            proof['tests'][test + '-' + mode] = entry
            entry['actual'] = result = task(mode)
            if mode in INVALID and any(o['event'] == 'decoded' for o in result['output']):
                assert not result['remainingPids'] and not DEC.exists(), result
                entry['finding'] = 'Underlying decoder emitted success metadata for an invalid fixture'
                recover(entry)
                entry['status'] = 'Fail'
                print(test, mode, 'Fail', flush=True)
                continue
            failed(result)
            if mode == 'oom':
                assert counters(result, 'memory.events', 'oom_kill') > 0, result
                assert counters(result, 'memory.events', 'oom_group_kill') > 0, result
            elif mode == 'pids':
                assert result['limits']['pids.events'] == 'max 0', result
                assert int(result['lastResources']['pids.events'].split()[1]) > 0, result
                assert result['lastResources']['pids.current'] == '32', result
                assert any(o.get('denied') is True for o in result['output']), result
                assert result['unitResult']['ExecMainStatus'] == '19'
            elif mode in INVALID:
                assert result['unitResult']['ExecMainStatus'] == '2', result
            elif mode == 'crash':
                assert result['unitResult']['ExecMainStatus'] == '17', result
            else:
                assert result.get('reason') == 'timeout' or result['unitResult']['Result'] == 'timeout', result
                assert 30000 <= result['killIssuedMs'] <= result['cleanupConfirmedMs'] <= 32000, result
            recover(entry)
            print(test, mode, 'Pass', flush=True)
        entry = {'id': 'T05', 'input': 'idle Worker SIGKILL', 'expected': 'Worker exits and restarts with no decoder residue', 'status': 'Fail'}
        proof['tests']['T05-worker'] = entry
        assert not DEC.exists()
        command('systemctl', 'kill', '--kill-whom=main', '--signal=SIGKILL', 'forge-media-worker')
        for _ in range(40):
            if not Path('/proc', worker).exists():
                break
            time.sleep(0.05)
        assert not Path('/proc', worker).exists() and not DEC.exists()
        entry['exitStatus'] = command('systemctl', 'show', 'forge-media-worker', '-p', 'ExecMainStatus', '--value')
        assert entry['exitStatus'] == '9'
        unchanged(baseline, health())
        command('systemctl', 'start', 'forge-media-worker')
        wait_ready()
        worker = command('systemctl', 'show', 'forge-media-worker', '-p', 'MainPID', '--value')
        recover(entry)
        proof['after'] = health()
        unchanged(baseline, proof['after'])
        proof['status'] = 'passed' if all(e['status'] == 'Pass' for e in proof['tests'].values()) else 'failed'
    except BaseException as error:
        proof['error'] = f'{type(error).__name__}: {error}'
        raise
    finally:
        try:
            command('systemctl', 'stop', 'forge-media-decoder', 'forge-media-worker', 'forge-media-broker', 'forgemedia.slice')
            proof['stopped'] = not CG.exists()
        finally:
            path.write_text(json.dumps(proof, indent=2) + '\n')


if __name__ == '__main__':
    run()
