#!/usr/bin/env python3
"""Small stdin/stdout bridge to the existing Mac mini GameResearch reader."""
import json
import os
import subprocess
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path('/Users/moss/Library/Application Support/GameResearch')
READER = ROOT / 'scripts' / 'agent_knowledge.py'
MAX_REQUEST = 16_384
MAX_CONTENT = 9_000
MAX_RESULTS = 10
ALLOWED_PREFIXES = ('18-玩法理论/', '17-自动研究/报告/')
ALLOWED_FILES = {'18-玩法理论/理论复用索引.md'}


def fail(code):
    print(json.dumps({'ok': False, 'error': code}, ensure_ascii=False))
    raise SystemExit(0)


def allowed_path(value):
    if not isinstance(value, str) or len(value) > 500 or value.startswith('/') or '\\' in value:
        return False
    parts = value.split('/')
    if any(part in ('', '.', '..') or part.startswith('.') for part in parts):
        return False
    if not value.endswith('.md') or not (value in ALLOWED_FILES or value.startswith(ALLOWED_PREFIXES)):
        return False
    unresolved = ROOT / value
    current = ROOT
    for part in parts:
        current = current / part
        if current.is_symlink():
            return False
    target = unresolved.resolve(strict=True)
    return target.is_relative_to(ROOT.resolve()) and target.is_file()


def run_reader(args):
    env = {'PATH': '/usr/bin:/bin', 'LANG': 'en_US.UTF-8', 'HOME': '/Users/moss'}
    return subprocess.run(['/usr/bin/python3', str(READER), *args], cwd=str(ROOT), env=env,
                          capture_output=True, text=True, timeout=12, check=False)


def main():
    raw = sys.stdin.buffer.read(MAX_REQUEST + 1)
    if len(raw) > MAX_REQUEST:
        fail('REQUEST_TOO_LARGE')
    try:
        request = json.loads(raw)
    except Exception:
        fail('INVALID_REQUEST')
    if not isinstance(request, dict) or request.get('operation') not in ('search', 'read', 'related'):
        fail('INVALID_OPERATION')
    operation = request['operation']
    args = [operation]
    if operation == 'read':
        relative = request.get('path')
        if not allowed_path(relative):
            fail('PATH_NOT_ALLOWED')
        args += [relative, '--json']
    else:
        query = request.get('query')
        limit = request.get('limit', 5 if operation == 'related' else 8)
        if not isinstance(query, str) or not query.strip() or len(query) > 240:
            fail('INVALID_QUERY')
        if not isinstance(limit, int) or not 1 <= limit <= MAX_RESULTS:
            fail('INVALID_LIMIT')
        args += [query.strip(), '--limit', str(limit), '--json']
        kind = request.get('kind')
        if operation == 'search' and kind:
            if kind not in ('理论卡片', '验证记录', '覆盖度报告', '报告', '主控'):
                fail('INVALID_KIND')
            args += ['--kind', kind]
    try:
        result = run_reader(args)
    except subprocess.TimeoutExpired:
        fail('READER_TIMEOUT')
    if result.returncode != 0:
        fail('READER_ERROR')
    try:
        payload = json.loads(result.stdout)
    except Exception:
        if operation != 'read':
            fail('INVALID_READER_RESPONSE')
        payload = {'path': request['path'], 'content': result.stdout}
    rows = payload if isinstance(payload, list) else [payload]
    documents = []
    for row in rows[:MAX_RESULTS]:
        if not isinstance(row, dict):
            continue
        relative = row.get('path')
        if not isinstance(relative, str) or not allowed_path(relative):
            continue
        stat = (ROOT / relative).stat()
        content = row.get('content') if operation in ('read', 'related') else None
        snippet = row.get('snippet') if isinstance(row.get('snippet'), str) else None
        documents.append({
            'title': Path(relative).stem,
            'path': relative,
            'source': 'GameResearch Markdown',
            'updatedAt': datetime.fromtimestamp(stat.st_mtime).astimezone().isoformat(),
            **({'content': content[:MAX_CONTENT]} if isinstance(content, str) else {}),
            **({'snippet': snippet[:1_000]} if snippet else {}),
        })
    print(json.dumps({'ok': True, 'operation': operation, 'documents': documents}, ensure_ascii=False))


if __name__ == '__main__':
    main()
