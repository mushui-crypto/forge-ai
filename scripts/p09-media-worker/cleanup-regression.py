"""Exercise the persistent latch with a fake cgroup, without touching systemd."""
import tempfile
from pathlib import Path
from unittest.mock import patch

import runtime

with tempfile.TemporaryDirectory() as directory:
    root = Path(directory)
    latch = root / 'latch'
    latch.touch()
    group = root / 'fake-cgroup'
    group.mkdir()
    with patch.object(runtime, 'LATCH', latch), patch.object(runtime, 'DEC', group):
        result = {'status': 'failed'}
        assert not runtime.finish_isolation(result, [], 0)
        assert result['reason'] == 'isolation_cleanup_failed' and latch.exists()
        group.rmdir()
        assert runtime.run_task('png', None)['reason'] == 'isolation_quarantined'
        assert latch.exists()
print('cleanup failure persists across admission attempts')
