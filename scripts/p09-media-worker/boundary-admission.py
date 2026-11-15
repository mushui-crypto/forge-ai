"""Serial boundary fixtures and a bounded Unix socket backlog probe."""
import concurrent.futures
import errno
import json
import socket
import sys
import time
from pathlib import Path

from runtime import BASE, CG, CONTROL, DEC, TASK, command, receive, request, send
from verify import EVIDENCE, health, normal_result, run_guarded, unchanged, wait_ready

units = ('forge-media-worker', 'forge-media-broker', 'forge-media-decoder', 'forgemedia.slice')
report = {'boundaries': {}, 'admission': {}, 'samples': []}
baseline = health()
report['before'] = baseline
try:
    assert not CG.exists() and not (TASK/'isolation-latched').exists()
    command('systemctl', 'start', units[0])
    wait_ready()
    expected = {'edge-max': (16384, 1), 'pixels-max': (8000, 5000), 'bytes-max': (2, 3)}
    for mode in (() if '--admission-only' in sys.argv else (*expected, 'edge-over', 'pixels-over', 'bytes-over', 'pixels-truncated', 'zero-width')):
        result = run_guarded(mode, baseline, report['samples'])
        output = [item for item in result.get('output', []) if item['event'] == 'decoded']
        clean = result.get('remainingPids') == [] and not DEC.exists()
        if mode in expected:
            passed = (result['status'] == 'succeeded' and len(output) == 1 and
                      (output[0]['width'], output[0]['height']) == expected[mode])
        else:
            passed = (result['status'] == 'failed' and not output and
                      result.get('unitResult', {}).get('ExecMainStatus') == '2')
        report['boundaries'][mode] = {'bytes': (BASE/'fixtures'/f'{mode}.bin').stat().st_size,
                                      'pass': passed and clean, 'result': result}
        print(mode, passed and clean, flush=True)
        assert clean
        time.sleep(2)  # Preserve the existing systemd start-rate guard.

    task = {'mode': 'near', 'taskId': 'boundary-admission'}
    with concurrent.futures.ThreadPoolExecutor() as pool:
        first = pool.submit(request, CONTROL, task)
        for _ in range(100):
            if DEC.exists() and (TASK/'go').exists():
                break
            time.sleep(0.03)
        else:
            raise AssertionError('decoder not active')
        queue = []
        rejected = 0
        try:
            for _ in range(4):
                conn = socket.socket(socket.AF_UNIX)
                conn.setblocking(False)
                try:
                    conn.connect(CONTROL)
                except OSError as error:
                    conn.close()
                    assert error.errno == errno.EAGAIN
                    rejected += 1
                else:
                    conn.settimeout(35)
                    queue.append(conn)
                    send(conn, task)
            assert 1 <= len(queue) <= 2 and rejected >= 2
            while not first.done():
                unchanged(baseline, health())
                assert len([p for p in CG.glob('*decoder*') if p.is_dir()]) <= 1
                time.sleep(0.4)
            result = first.result()
            normal_result(result, 'png')
            replies = [receive(conn) for conn in queue]
            assert all(reply == {**result, 'replayed': True} for reply in replies)
            assert result['parent']['memory.max'] == '536870912'
            report['admission'].update(queued=len(queue), rejected=rejected, result=result, replies=replies)
        finally:
            for conn in queue:
                conn.close()
    recovery = request(CONTROL, {'mode': 'png'})
    normal_result(recovery, 'png')
    report['admission']['recovery'] = recovery
    latch = TASK/'isolation-latched'
    assert not DEC.exists()
    latch.touch(mode=0o600, exist_ok=False)
    try:
        denied = request(CONTROL, {'mode': 'png'})
        assert denied == {'status': 'failed', 'reason': 'isolation_quarantined'} and not DEC.exists()
        report['admission']['quarantine'] = denied
    finally:
        latch.unlink()
    report['after'] = health()
    unchanged(baseline, report['after'])
finally:
    command('systemctl','stop',*units,timeout=8)
    report['stopped'] = not CG.exists()
    (EVIDENCE/'boundary-admission.json').write_text(json.dumps(report,indent=2)+'\n')
