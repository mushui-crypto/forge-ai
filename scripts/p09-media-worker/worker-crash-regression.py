"""Kill only the dedicated Worker while its synthetic task is running."""
import concurrent.futures
import json
import time
from pathlib import Path

from runtime import CONTROL, DEC, TASK, command, request
from verify import health, unchanged, normal_result, wait_ready

baseline = health()
wait_ready()
with concurrent.futures.ThreadPoolExecutor() as pool:
    future = pool.submit(request, CONTROL, {'mode': 'timeout'})
    for _ in range(100):
        unchanged(baseline, health())
        if DEC.exists() and not future.done():
            events = [json.loads(line) for line in (TASK/'result.jsonl').read_text().splitlines()]
            if any(event['event'] == 'descendant' for event in events):
                break
        time.sleep(0.03)
    else:
        raise AssertionError('decoder task never became active')
    pids = (DEC/'cgroup.procs').read_text().split()
    assert len(pids) >= 2
    start = time.monotonic()
    command('systemctl', 'kill', '--kill-whom=main', '--signal=SIGKILL', 'forge-media-worker')
    try:
        result = future.result()
    except (ValueError, ConnectionResetError):
        result = None
    assert result is None, result
    for _ in range(100):
        if not DEC.exists() and not any(Path('/proc', pid).exists() for pid in pids):
            break
        time.sleep(0.03)
    else:
        raise AssertionError('decoder group or observed PID remained')
    cleanup_ms = round((time.monotonic()-start)*1000, 3)
events = [json.loads(line) for line in (TASK/'result.jsonl').read_text().splitlines()]
assert not any(e['event'] == 'decoded' for e in events)
unchanged(baseline, health())
command('systemctl', 'start', 'forge-media-worker')
wait_ready()
recovery = request(CONTROL, {'mode': 'png'})
normal_result(recovery, 'png')
after = health()
unchanged(baseline, after)
print(json.dumps({'pids': pids, 'cleanupMs': cleanup_ms, 'response': result,
                  'decoderOutput': events, 'recovery': recovery, 'before': baseline, 'after': after}))
