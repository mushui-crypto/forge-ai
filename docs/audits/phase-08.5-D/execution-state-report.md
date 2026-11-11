# Execution State Report

| State | Persisted job state | Frozen TaskRun mapping | Behavior/evidence |
|---|---|---|---|
| queued | queued | pending | Idempotent enqueue after explicit plan confirmation; PostgreSQL route test |
| running | running | running | Lease + heartbeat; worker commits each validated step and Invocation |
| paused | paused | paused | Boundary pause; completed steps are skipped on resume; resume rejects pending/unknown calls or running steps |
| completed | completed | succeeded | Worker completes the TaskRun after all validated plan steps |
| failed | failed | failed | Captures error type without exposing provider body |
| cancelled | cancelled | cancelled | Queued/paused cancellation; running cancellation requests stop at a safe boundary |
| outcome_unknown | outcome_unknown | paused | Expired lease after any Invocation/step began, or uncertain in-flight model request; never auto-replayed |

An expired lease is safely returned to `queued` when every TaskRun step is either `pending` or `succeeded`, all persisted Invocations succeeded, successful Tool Invocation count matches succeeded step count, and Model Invocations only accompany already succeeded steps. The runner skips those succeeded steps after reclaiming the job. Any running/failed step, pending/failed/unknown Invocation, or model call without a committed successful step yields `outcome_unknown` and no automatic replay. Real PostgreSQL recovery coverage tests pre-execution, after a committed Tool step, and during a pending image-model request.

Run detail and task Invocation APIs persist progress. The Server Mode panel refreshes task, run, step, and Invocation state every 1.5 seconds while the task detail is open. End-to-end resume after a process crash between provider response and durable result remains unverified and is treated as outcome unknown rather than replayed.
