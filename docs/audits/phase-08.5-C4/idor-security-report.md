# IDOR Security Report

## PostgreSQL route evidence

`scripts/p085-c4-business.test.mjs` establishes two registered users and separate owner projects, then seeds real PG resources under both. With User A's valid Session it verifies:

- Other Project ID replacement and foreign Canvas, Asset, AssetVersion parent-list, Task, TaskRun, Workflow Definition, Workflow Execution, Review, and Export IDs return 404 under Project A.
- Foreign AgentInvocation rows do not appear in User A's Task invocation list; foreign NodeRun rows do not appear in User A's Workflow Execution detail.
- A Project A Canvas PATCH containing User B's CanvasObject ID as an upsert or delete returns 404. User B's stored CanvasObject remains unchanged.
- A new Project A CanvasObject that references User B's Asset and AssetVersion is rejected as 404 before write; no object row is created.
- Asset metadata update and soft-delete attempts against User B's Asset return 404; User B's payload and deletion state remain unchanged.
- An Export can be prepared from a real Project A AssetVersion and material metadata. Its retrieved source snapshot retains Project A Asset and Version IDs. Project B Export IDs cannot be fetched under Project A.
- Preparing an Export using User B's Asset/Version IDs under Project A returns 404.
- Denial audit events are written against the attempted Project A scope; no success audit is written against User B's Project or Asset for the attacks.

Private cross-project resources return 404. The test deliberately avoids making existence distinguishable through response codes.

## Routes that do not exist

CanvasObject, AssetVersion, AgentInvocation, and NodeRun have no standalone by-ID HTTP routes in the current API. Their parent/list routes are scoped, and nested foreign CanvasObject writes are tested. There is no file download route returning bytes; download is unavailable without object storage. Runtime creation endpoints for Task, Workflow Execution, and Review are unavailable and are not claimed as tested.

## Remaining limits

Historical source snapshots are verified for a real prepared Export and constrained by repository validation when written. The currently exposed API does not accept arbitrary execution/review snapshot writes; malicious historical-reference creation through a route therefore cannot be exercised until those runtime routes exist. File-download cross-project IDOR is not applicable to an absent binary route. These are explicit scope limits, not passing tests.
