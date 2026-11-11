# Storage Adapter Report

## Composition

`src/main.tsx` selects Server Mode only when `?mode=server` is present. It lazy-loads `ServerModeWorkspace` without loading the Local workspace providers. Otherwise `LocalWorkspace` mounts the pre-existing Local Service Graph and IndexedDB behavior.

The Server Mode API router constructs `createPostgresRepositories(pool)` as the Server Adapter. Writes construct the same adapter with a transaction client. `ServerModeService` depends on a narrow `ServerModeStoragePort` comprising only its Project, Context, Canvas, Asset, Task, Invocation, Material, Workflow, Review, and Export repositories. It does not execute SQL.

## Local Adapter

The existing Local Service Graph remains the Local Adapter. No migration, dual write, cross-mode read, or automatic copy was added. The default route remains Local Mode.

## Contract and limit

Domain payloads use the existing domain contracts. The current server repositories are grouped in `PostgresRepositorySet`; a separate newly unified Local/Server repository abstraction was not introduced because IndexedDB and PostgreSQL transaction semantics differ. Membership/project creation continues through the existing C2 `MembershipService`.

## Verification

Chrome switched Local → Server → Local, then restored the authenticated Server project after reopening. Existing Local browser/regression tests are reported separately; C4 does not claim a full Local data audit.
