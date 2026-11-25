#!/usr/bin/env python3
"""Read-only local bridge for the approved GameResearch and Obsidian sources."""
import json
import os
import re
import subprocess
import sys
from datetime import datetime
from pathlib import Path

DEFAULT_GAMERESEARCH_ROOT = Path('/Users/moss/Library/Application Support/GameResearch')
DEFAULT_OBSIDIAN_VAULT_ROOT = Path('/Users/moss/Documents/Mushui')
MAX_REQUEST = 16_384
MAX_CONTENT = 9_000
MAX_RESULTS = 10
MAX_MARKDOWN_BYTES = 2_000_000
GAMERESEARCH_PREFIXES = ('18-玩法理论/', '17-自动研究/报告/')
GAMERESEARCH_FILES = {'18-玩法理论/理论复用索引.md'}
OBSIDIAN_FORBIDDEN_PARTS = {
    '.obsidian', '.trash', 'private', 'privates', 'personal', 'backup', 'backups',
    'log', 'logs', 'script', 'scripts', 'daily notes', 'daily-notes',
}


def fail(code):
    print(json.dumps({'ok': False, 'code': code}, ensure_ascii=False))
    raise SystemExit(0)


def configured_path(name, fallback):
    value = os.environ.get(name)
    return Path(value).expanduser() if value else fallback


def gameresearch_root():
    return configured_path('FORGE_KNOWLEDGE_GAMERESEARCH_ROOT', DEFAULT_GAMERESEARCH_ROOT).resolve()


def obsidian_vault_root():
    return configured_path('FORGE_KNOWLEDGE_OBSIDIAN_VAULT_ROOT', DEFAULT_OBSIDIAN_VAULT_ROOT)


def obsidian_allowed_root():
    value = os.environ.get('FORGE_KNOWLEDGE_OBSIDIAN_ROOT')
    if not value:
        return None
    candidate = Path(value).expanduser()
    vault = obsidian_vault_root()
    try:
        if not candidate.is_absolute() or candidate.is_symlink() or vault.is_symlink():
            return None
        resolved_vault = vault.resolve(strict=True)
        resolved_candidate = candidate.resolve(strict=True)
        if resolved_candidate == resolved_vault or not resolved_candidate.is_relative_to(resolved_vault):
            return None
        if any(part.casefold() in OBSIDIAN_FORBIDDEN_PARTS or part.startswith('.')
               for part in resolved_candidate.relative_to(resolved_vault).parts):
            return None
        current = resolved_vault
        for part in resolved_candidate.relative_to(resolved_vault).parts:
            current = current / part
            if current.is_symlink():
                return None
        return resolved_candidate if resolved_candidate.is_dir() else None
    except (OSError, RuntimeError, ValueError):
        return None


def is_forbidden_relative(relative):
    return any(part.startswith('.') or part.casefold() in OBSIDIAN_FORBIDDEN_PARTS for part in relative.parts)


def safe_relative(value):
    if not isinstance(value, str) or not value or len(value) > 500 or value.startswith('/') or '\\' in value:
        return None
    parts = value.split('/')
    if any(part in ('', '.', '..') or part.startswith('.') for part in parts):
        return None
    return Path(*parts)


def safe_file(root, value, *, obsidian=False):
    relative = safe_relative(value)
    if relative is None or relative.suffix.lower() != '.md':
        return None
    if obsidian and is_forbidden_relative(relative):
        return None
    if not obsidian and not (value in GAMERESEARCH_FILES or value.startswith(GAMERESEARCH_PREFIXES)):
        return None
    if root.is_symlink():
        return None
    current = root
    for part in relative.parts:
        current = current / part
        if current.is_symlink():
            return None
    try:
        resolved_root = root.resolve(strict=True)
        resolved = (root / relative).resolve(strict=True)
        if not resolved.is_relative_to(resolved_root) or not resolved.is_file():
            return None
        if resolved.stat().st_size > MAX_MARKDOWN_BYTES:
            return None
        return resolved
    except (OSError, RuntimeError, ValueError):
        return None


def timestamp(path):
    return datetime.fromtimestamp(path.stat().st_mtime).astimezone().isoformat()


def document(path, root, source_key, *, content=None, snippet=None):
    relative_root = obsidian_vault_root().resolve() if source_key == 'obsidian' else root
    relative = path.relative_to(relative_root).as_posix()
    source_name = 'Obsidian Markdown' if source_key == 'obsidian' else 'GameResearch Markdown'
    result = {
        'title': path.stem,
        'path': relative,
        'source': source_name,
        'sourceKey': source_key,
        'updatedAt': timestamp(path),
    }
    if content is not None:
        result['content'] = content[:MAX_CONTENT]
    if snippet:
        result['snippet'] = snippet[:1_000]
    return result


def run_gameresearch(request, root):
    reader = root / 'scripts' / 'agent_knowledge.py'
    if not root.is_dir() or not reader.is_file():
        return [], 'READER_UNAVAILABLE'
    operation = request['operation']
    args = [operation]
    if operation == 'read':
        path = request.get('path')
        if not isinstance(path, str) or safe_file(root, path) is None:
            return [], 'PATH_NOT_ALLOWED'
        args.append(path)
    elif operation in ('search', 'related'):
        query = request['query']
        args.extend([query, '--limit', str(request['limit']), '--json'])
        if operation == 'search' and request.get('kind'):
            args.extend(['--kind', request['kind']])
    args.append('--json')
    env = {'PATH': '/usr/bin:/bin', 'LANG': 'en_US.UTF-8', 'HOME': '/Users/moss', 'GAMERESEARCH_ROOT': str(root)}
    try:
        result = subprocess.run(['/usr/bin/python3', str(reader), *args], cwd=str(root), env=env,
                                capture_output=True, text=True, timeout=12, check=False)
    except (OSError, subprocess.TimeoutExpired):
        return [], 'READER_UNAVAILABLE'
    if result.returncode != 0:
        return [], 'READER_UNAVAILABLE'
    try:
        payload = json.loads(result.stdout)
    except (json.JSONDecodeError, TypeError):
        return [], 'READER_UNAVAILABLE'
    rows = payload if isinstance(payload, list) else [payload]
    docs = []
    for row in rows[:MAX_RESULTS]:
        if not isinstance(row, dict) or not isinstance(row.get('path'), str):
            continue
        path = safe_file(root, row['path'])
        if path is None:
            continue
        content = row.get('content') if operation in ('read', 'related') else None
        snippet = row.get('snippet') if isinstance(row.get('snippet'), str) else None
        docs.append(document(path, root, 'gameresearch', content=content, snippet=snippet))
    return docs, None


def count_gameresearch(root):
    """Count the Reader's allowlisted files without applying the result-page cap."""
    reader = root / 'scripts' / 'agent_knowledge.py'
    if not root.is_dir() or not reader.is_file():
        return 0, 'READER_UNAVAILABLE'
    env = {'PATH': '/usr/bin:/bin', 'LANG': 'en_US.UTF-8', 'HOME': '/Users/moss', 'GAMERESEARCH_ROOT': str(root)}
    try:
        result = subprocess.run(['/usr/bin/python3', str(reader), 'list', '--json'], cwd=str(root), env=env,
                                capture_output=True, text=True, timeout=12, check=False)
    except (OSError, subprocess.TimeoutExpired):
        return 0, 'READER_UNAVAILABLE'
    if result.returncode != 0:
        return 0, 'READER_UNAVAILABLE'
    try:
        rows = json.loads(result.stdout)
    except (json.JSONDecodeError, TypeError):
        return 0, 'READER_UNAVAILABLE'
    if not isinstance(rows, list):
        return 0, 'READER_UNAVAILABLE'
    return sum(1 for row in rows if isinstance(row, dict) and isinstance(row.get('path'), str)
               and safe_file(root, row['path']) is not None), None


def obsidian_files(root):
    result = []
    for directory, names, files in os.walk(root, followlinks=False):
        current = Path(directory)
        names[:] = [name for name in names
                    if not name.startswith('.') and name.casefold() not in OBSIDIAN_FORBIDDEN_PARTS
                    and not (current / name).is_symlink()]
        for name in files:
            if name.startswith('.') or not name.lower().endswith('.md'):
                continue
            path = safe_file(root, (current / name).relative_to(root).as_posix(), obsidian=True)
            if path is not None:
                result.append(path)
    return sorted(result, key=lambda path: path.relative_to(root).as_posix().casefold())


def query_terms(query):
    terms = []
    for match in re.finditer(r'[\u4e00-\u9fff]+|[a-zA-Z0-9_]+', query.casefold()):
        token = match.group(0)
        if re.fullmatch(r'[\u4e00-\u9fff]+', token):
            if len(token) <= 3:
                terms.append(token)
            else:
                terms.extend(token[index:index + 2] for index in range(len(token) - 1))
        else:
            if len(token) > 1:
                terms.append(token)
    return list(dict.fromkeys(terms))


def matching_obsidian(request, root):
    if request['operation'] == 'read':
        relative = safe_relative(request.get('path', ''))
        vault = obsidian_vault_root()
        target = None
        if relative is not None:
            try:
                vault_relative = (vault.resolve(strict=True) / relative).relative_to(root.resolve()).as_posix()
                target = safe_file(root, vault_relative, obsidian=True)
            except (OSError, RuntimeError, ValueError):
                target = None
        if target is None:
            return [], 'PATH_NOT_ALLOWED'
        try:
            return [document(target, root, 'obsidian', content=target.read_text(encoding='utf-8', errors='replace'))], None
        except OSError:
            return [], 'READER_UNAVAILABLE'
    query = request['query'].strip().casefold()
    terms = query_terms(query)
    matches = []
    for path in obsidian_files(root):
        try:
            text = path.read_text(encoding='utf-8', errors='replace')
        except OSError:
            continue
        haystack = text.casefold()
        score = sum(haystack.count(term) for term in terms)
        phrase = query in haystack
        if score or phrase:
            first_term = next((term for term in terms if term in haystack), '')
            position = haystack.find(first_term) if first_term else 0
            start = max(0, position - 180)
            snippet = re.sub(r'\s+', ' ', text).strip()[start:start + 700]
            matches.append((score + (100 if phrase else 0), path, snippet, text))
    matches.sort(key=lambda row: (-row[0], row[1].relative_to(root).as_posix().casefold()))
    docs = []
    for _, path, snippet, content in matches[:request['limit']]:
        docs.append(document(path, root, 'obsidian', content=content if request['operation'] == 'related' else None, snippet=snippet))
    return docs, None


def source_status(root_game, root_obsidian):
    game_count, game_reason = count_gameresearch(root_game)
    obsidian_root = obsidian_allowed_root()
    obsidian_status = {'available': bool(obsidian_root), 'documentCount': len(obsidian_files(obsidian_root)) if obsidian_root else 0}
    if not obsidian_root:
        obsidian_status['reason'] = 'NOT_CONFIGURED' if not os.environ.get('FORGE_KNOWLEDGE_OBSIDIAN_ROOT') else 'NOT_FOUND'
    return {
        'obsidian': obsidian_status,
        'gameresearch': {'available': game_reason is None, 'documentCount': game_count, **({'reason': game_reason} if game_reason else {})},
    }


def run(request):
    operation = request.get('operation')
    if operation == 'status':
        return {'ok': True, 'operation': 'status', 'sources': source_status(gameresearch_root(), obsidian_allowed_root())}
    source = request.get('source', 'gameresearch')
    if source not in ('obsidian', 'gameresearch', 'both'):
        fail('INVALID_SOURCE')
    if operation not in ('search', 'read', 'related'):
        fail('INVALID_OPERATION')
    if operation == 'read' and source == 'both':
        fail('INVALID_SOURCE')
    if operation in ('search', 'related'):
        query = request.get('query')
        limit = request.get('limit', 5 if operation == 'related' else 8)
        if not isinstance(query, str) or not query.strip() or len(query) > 240:
            fail('INVALID_QUERY')
        if not isinstance(limit, int) or not 1 <= limit <= MAX_RESULTS:
            fail('INVALID_LIMIT')
        request['query'] = query.strip()
        request['limit'] = limit
        kind = request.get('kind')
        if kind and (operation != 'search' or kind not in ('理论卡片', '验证记录', '覆盖度报告', '报告', '主控')):
            fail('INVALID_KIND')
    docs = []
    errors = []
    if source in ('gameresearch', 'both'):
        rows, error = run_gameresearch(request, gameresearch_root())
        docs.extend(rows)
        if error:
            errors.append(error)
    if source in ('obsidian', 'both'):
        root = obsidian_allowed_root()
        if root is None:
            errors.append('OBSIDIAN_NOT_CONFIGURED')
        else:
            rows, error = matching_obsidian(request, root)
            docs.extend(rows)
            if error:
                errors.append(error)
    if errors and not docs:
        fail(errors[0])
    return {'ok': True, 'operation': operation, 'documents': docs[:request.get('limit', MAX_RESULTS)]}


def main():
    raw = sys.stdin.buffer.read(MAX_REQUEST + 1)
    if len(raw) > MAX_REQUEST:
        fail('REQUEST_TOO_LARGE')
    try:
        request = json.loads(raw)
    except Exception:
        fail('INVALID_REQUEST')
    if not isinstance(request, dict):
        fail('INVALID_REQUEST')
    print(json.dumps(run(request), ensure_ascii=False))


if __name__ == '__main__':
    main()
