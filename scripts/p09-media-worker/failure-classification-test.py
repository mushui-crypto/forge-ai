"""Evidence classifier coverage. Live systemd cases run via run-isolated.sh formal."""
import unittest
from runtime import failure_class

INVOCATION = 'a' * 32


def observation(unit_result='signal', **changes):
    return {
        'invocation': {'InvocationID': INVOCATION, 'MainPID': '17', 'ExecMainStartTimestampMonotonic': '123'},
        'unitResult': {'InvocationID': INVOCATION, 'ActiveState': 'failed',
                       'Result': unit_result, 'ExecMainStatus': '9'},
        **changes
    }


class FailureClassification(unittest.TestCase):
    def test_plain_sigkill_is_process_crash(self):
        self.assertEqual(failure_class(observation()), 'ProcessCrash')

    def test_systemd_oom_result(self):
        self.assertEqual(failure_class(observation('oom-kill')), 'OOMKilled')

    def test_leaf_counter_resolves_generic_signal(self):
        result = observation(limits={'memory.events': 'oom_kill 0'}, lastResources={'memory.events': 'oom_kill 2'})
        self.assertEqual(failure_class(result), 'OOMKilled')
        result['unitResult']['Result'] = 'success'
        self.assertEqual(failure_class(result), 'Unknown')

    def test_parent_counter_does_not_identify_a_leaf(self):
        result = observation(beforeParent={'memory.events': 'oom_kill 1'}, afterParent={'memory.events': 'oom_kill 2'})
        self.assertEqual(failure_class(result), 'Unknown')

    def test_conflicting_invocation_or_reason(self):
        result = observation('oom-kill')
        result['unitResult']['InvocationID'] = 'b' * 32
        self.assertEqual(failure_class(result), 'Unknown')
        self.assertEqual(failure_class(observation('oom-kill', reason='timeout')), 'Unknown')

    def test_deadline_and_cancel(self):
        self.assertEqual(failure_class(observation('timeout')), 'Timeout')
        self.assertEqual(failure_class({'reason': 'timeout'}), 'Timeout')
        self.assertEqual(failure_class(observation(reason='timeout', killWritten=True,
                                                    killIssuedMs=30000, mainExitMs=30001)), 'Timeout')
        self.assertEqual(failure_class(observation(reason='client_disconnected')), 'Cancelled')

    def test_deadline_does_not_override_earlier_or_unattributed_exit(self):
        result = observation(reason='timeout', killWritten=True, killIssuedMs=30000, mainExitMs=29999)
        self.assertEqual(failure_class(result), 'Unknown')
        result['mainExitMs'] = 30001
        result['unitResult']['InvocationID'] = ''
        self.assertEqual(failure_class(result), 'Unknown')

    def test_monitor_failure_cleanup_failure_and_latch_rejection(self):
        self.assertEqual(failure_class(observation(reason='monitor_unavailable')), 'Unknown')
        self.assertEqual(failure_class(observation(reason='isolation_cleanup_failed')), 'CleanupFailed')
        self.assertEqual(failure_class({'reason': 'isolation_quarantined'}), 'WorkerUnavailable')

    def test_success_can_use_private_unit_report_after_gc(self):
        result = observation('success', status='succeeded', output=[{'event': 'started', 'pid': 17}])
        result['unitResult'] = {'InvocationID': '', 'ActiveState': 'inactive', 'Result': 'success'}
        self.assertEqual(failure_class(result), 'Succeeded')
        result['output'][0]['pid'] = 0
        self.assertEqual(failure_class(result), 'Unknown')


if __name__ == '__main__':
    unittest.main()
