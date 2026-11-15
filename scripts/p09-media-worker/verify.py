"""Root-operated, serial qualification checks. No OOM/exhaustion tests."""
import concurrent.futures
import hashlib
import json
import os
import pwd
import subprocess
import sys
import time
from pathlib import Path
from runtime import CG, DEC, CONTROL, TASK, command, request, snapshot

EVIDENCE = Path('/var/lib/forge-media-qualification/evidence')
SERVICES = ['options-demo.service', 'options-demo-akshare.service']
CONTAINERS = ['xingheng-web-1', 'xingheng-api-1', 'portfolio-agent-web', 'mushui-portfolio-portfolio-1']


def health():
    memory = dict(line.split(':', 1) for line in Path('/proc/meminfo').read_text().splitlines())
    info = {'availableKiB': int(memory['MemAvailable'].split()[0]),
            'swapUsedKiB': int(memory['SwapTotal'].split()[0])-int(memory['SwapFree'].split()[0]),
            'memoryPressure': Path('/proc/pressure/memory').read_text(), 'services': {}, 'containers': {}}
    for unit in SERVICES:
        text = command('systemctl', 'show', unit, '-p', 'MainPID', '-p', 'ActiveState', '-p', 'NRestarts', '-p', 'ControlGroup')
        info['services'][unit] = dict(line.split('=', 1) for line in text.splitlines())
        assert info['services'][unit]['ActiveState'] == 'active'
    for name in CONTAINERS:
        # Explicit fields only; never persist env, labels, credentials or whole inspect output.
        text = command('docker', 'inspect', '--format', '{{.State.Running}}|{{.State.Pid}}|{{.RestartCount}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}', name)
        values = text.split('|')
        assert values[0] == 'true' and values[3] in ('healthy', 'none')
        info['containers'][name] = values
    assert info['availableKiB'] >= 256 * 1024, 'low available memory'
    assert float(info['memoryPressure'].splitlines()[1].split('avg10=')[1].split()[0]) <= 1, 'memory pressure'
    return info


def unchanged(before, after):
    assert before['services'] == after['services'], 'existing services changed'
    assert before['containers'] == after['containers'], 'existing containers changed'


def wait_ready():
    for _ in range(50):
        try:
            return request(CONTROL, {'mode': 'status'})
        except (OSError, ValueError):
            time.sleep(0.1)
    raise RuntimeError('worker not ready')


def normal_result(result, mode):
    assert result['status'] == 'succeeded', result
    assert not result['remainingPids'], result
    assert result['groupPopulated'] == 'absent' or 'populated 0' in result['groupPopulated']
    started = next(o for o in result['output'] if o['event'] == 'started')
    assert started['uid'] == pwd.getpwnam('forge-media-decoder').pw_uid
    assert all(started['denied'].values()), result
    decoded = next(o for o in result['output'] if o['event'] == 'decoded')
    assert (decoded['width'], decoded['height'], decoded['mediaType']) == (2, 3, 'image/'+mode)


def run_guarded(mode, baseline, samples):
    before = health()
    unchanged(baseline, before)
    samples.append(before)
    with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(request, CONTROL, {'mode': mode})
        while not future.done():
            try:
                now = health()
                unchanged(baseline, now)
                samples.append(now)
            except Exception:
                command('systemctl', 'stop', 'forge-media-decoder.service', 'forge-media-worker.service')
                raise
            time.sleep(0.4)
        result = future.result()
    after = health()
    unchanged(baseline, after)
    samples.append(after)
    return result


def fingerprint():
    files = list(Path('/opt/forge-media-worker/qualification').glob('*.py')) + list(Path('/opt/forge-media-worker/qualification').glob('*.mjs'))
    return {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in files}


if __name__ == '__main__':
    phase = sys.argv[1]
    assert phase in ('normal', 'abnormal') and os.getuid() == 0
    EVIDENCE.mkdir(mode=0o700, parents=True, exist_ok=True)
    report = {'phase': phase, 'status': 'failed', 'source': fingerprint(), 'checks': {}, 'samples': []}
    path = EVIDENCE / (phase+'.json')
    try:
        baseline = health()
        report['before'] = baseline
        if phase == 'normal':
            command('systemctl', 'start', 'forge-media-worker.service')
            identity = wait_ready()
            assert identity['uid'] == pwd.getpwnam('forge-media-worker').pw_uid
            assert identity['groups'] == [pwd.getpwnam('forge-media-worker').pw_gid]
            report['checks']['A_worker_low_privilege'] = identity
            report['workerLimits'] = snapshot(CG / 'forge-media-worker.service')
            report['brokerLimits'] = snapshot(CG / 'forge-media-broker.service')
            assert report['workerLimits']['memory.max'] == '67108864'
            assert report['brokerLimits']['memory.max'] == '67108864'
            # B: decoder idle gate, no input and no go signal. Stop before its deadline.
            (TASK / 'go').unlink(missing_ok=True)
            command('systemctl', 'start', 'forge-media-decoder.service')
            limits = snapshot(DEC)
            for key, value in {'memory.max':'268435456','memory.swap.max':'0','pids.max':'32','memory.oom.group':'1'}.items():
                assert limits[key] == value
            assert (CG / 'memory.max').read_text().strip() == '536870912'
            assert (DEC / 'cgroup.kill').exists()
            report['checks']['B_kernel_limits_idle'] = {'decoder':limits, 'parent':snapshot(CG)}
            command('systemctl', 'stop', 'forge-media-decoder.service')
            for mode in ('png','jpeg'):
                result = run_guarded(mode, baseline, report['samples'])
                normal_result(result, mode)
                report['checks']['C_'+mode] = result
            report['checks']['D_cleanup'] = all(not report['checks']['C_'+m]['remainingPids'] for m in ('png','jpeg'))
            previous = command('systemctl', 'show', 'forge-media-worker.service', '-p', 'MainPID', '--value')
            command('systemctl', 'stop', 'forge-media-worker.service')
            assert not Path('/proc', previous).exists()
            command('systemctl', 'start', 'forge-media-worker.service')
            identity = wait_ready()
            newpid = command('systemctl', 'show', 'forge-media-worker.service', '-p', 'MainPID', '--value')
            assert previous != newpid
            result = run_guarded('png', baseline, report['samples'])
            normal_result(result, 'png')
            report['checks']['E_restart'] = {'oldPid': previous, 'newPid': newpid, 'result': result}
        else:
            passed = json.loads((EVIDENCE/'normal.json').read_text())
            assert passed['status'] == 'passed' and passed['source'] == fingerprint(), 'A-E gate not satisfied'
            wait_ready()
            near = run_guarded('near', baseline, report['samples'])
            normal_result(near, 'png')
            assert 28000 <= near.get('mainExitMs', near['stopConfirmedMs']) < 30000, near
            report['checks']['near'] = near
            for mode in ('timeout', 'crash', 'cancel'):
                result = run_guarded(mode, baseline, report['samples'])
                assert result['status'] == 'failed', result
                assert not result.get('remainingPids', [True]), result
                assert not any(o['event'] == 'decoded' for o in result.get('output', [])), result
                assert any(o['event'] == 'descendant' for o in result.get('output', [])), result
                if mode == 'timeout':
                    assert result.get('reason') == 'timeout' or result['unitResult']['Result'] == 'timeout', result
                    assert 30000 <= result['killIssuedMs'] <= result.get('mainExitMs', result['stopConfirmedMs']) <= result['cleanupConfirmedMs'] <= result['elapsedMs'] <= 32000, result
                    assert result['cleanupConfirmedMs'] - result['killIssuedMs'] <= 2000, result
                if mode == 'cancel':
                    assert result.get('reason') == 'cancelled' and result['killWritten'], result
                if mode == 'crash':
                    assert result['unitResult']['ExecMainStatus'] == '17', result
                report['checks'][mode] = result
            recovered = run_guarded('png', baseline, report['samples'])
            normal_result(recovered, 'png')
            report['checks']['recovery'] = recovered
        report['after'] = health()
        unchanged(baseline, report['after'])
        report['status'] = 'passed'
    except BaseException as error:
        report['error'] = type(error).__name__+': '+str(error)
        raise
    finally:
        if report['status'] != 'passed' or phase == 'abnormal':
            subprocess.run(['systemctl','stop','forge-media-decoder.service','forge-media-worker.service','forge-media-broker.service'],timeout=15,check=False)
        path.write_text(json.dumps(report,indent=2)+'\n')
        print(json.dumps({'phase':phase,'status':report['status'],'checks':list(report['checks']),'evidence':str(path)}))
