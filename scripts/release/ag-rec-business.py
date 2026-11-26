"""Probe a private QA project using curl. Write one timing record per GET to stdout."""
import argparse
import concurrent.futures
import json
import subprocess
import tempfile
from pathlib import Path


def routes(qa):
    base = 'projects/' + qa['project'] + '/'
    checks = [
        ('canvas', base + 'canvases/' + qa['canvas'],
         lambda d: d.get('document', d).get('id') == qa['canvas']),
        ('board', base + 'production-plans/canvas/' + qa['canvas'],
         lambda d: any(p['id'] == qa['plan'] and len(p['draft']['board']['groups']) == 3 for p in d['plans'])),
        ('plan', base + 'production-plans/' + qa['legacy'], lambda d: d['id'] == qa['legacy']),
        ('asset', base + 'assets/' + qa['asset'] + '/versions/' + qa['version'],
         lambda d: d['version']['id'] == qa['version']),
        ('workflow', base + 'workflows/catalog', lambda d: d['items'] == [] and 'nextAfter' in d),
        ('history', base + 'conversations', lambda d: isinstance(d['conversations'], list)),
    ]
    if qa.get('historyFixture'):
        checks.append(('message', base + 'conversations/' + qa['historyFixture'],
                       lambda d: any(m['role'] == 'assistant' and len(m['content']) == 8057
                                     for m in d['messages'])))
    return checks


def probe(origin, cookie, case):
    name, path, validate = case
    record = {'name': name, 'route': path, 'valid': False}
    with tempfile.TemporaryDirectory() as tmp:
        headers, body = Path(tmp) / 'headers', Path(tmp) / 'body'
        times = '%{http_code} %{time_namelookup} %{time_connect} %{time_appconnect} %{time_starttransfer} %{time_total}'
        # Keep private cookies out of command arguments, logs and artifacts.
        result = subprocess.run(
            ['curl', '--noproxy', '*', '--silent', '--show-error', '--max-time', '15', '--config', '-',
             '-D', str(headers), '-o', str(body), '-w', times, origin + '/api/v1/' + path],
            input='header = "Cookie: ' + cookie + '"\n', capture_output=True, text=True)
        status, dns, connect, tls, first, total = result.stdout.split()
        lines = headers.read_text(errors='replace').splitlines() if headers.exists() else []
        fields = dict(line.lower().split(': ', 1) for line in lines if ': ' in line)
        record.update(status=int(status), request_id=fields.get('x-request-id'), curl_exit=result.returncode,
                      dns_ms=round(float(dns)*1000, 2), tcp_ms=round((float(connect)-float(dns))*1000, 2) if float(connect) else None,
                      tls_ms=round((float(tls)-float(connect))*1000, 2) if float(tls) else None,
                      ttfb_ms=round(float(first)*1000, 2), total_ms=round(float(total)*1000, 2),
                      upstream=fields.get('server-timing'))
        if status == '200' and result.returncode == 0:
            try:
                record['valid'] = bool(record['request_id'] and validate(json.loads(body.read_text())['data']))
            except (KeyError, ValueError, TypeError, AttributeError) as error:
                record['error'] = type(error).__name__
    print(json.dumps(record), flush=True)
    return record['valid']


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('origin')
    parser.add_argument('qa', type=Path)
    parser.add_argument('--parallel', action='store_true')
    args = parser.parse_args()
    qa = json.loads(args.qa.read_text())
    cookie = '; '.join(qa['cookies'])
    if any(c in cookie for c in '\r\n"\\'):
        raise ValueError('Invalid QA cookie')
    cases = routes(qa)
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(cases) if args.parallel else 1) as pool:
        checks = [pool.submit(probe, args.origin.rstrip('/'), cookie, case) for case in cases]
        return 0 if all([check.result() for check in checks]) else 1


if __name__ == '__main__':
    raise SystemExit(main())
