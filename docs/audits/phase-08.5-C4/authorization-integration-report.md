# Authorization Integration Report

## Actual C3 foundation

The inspected C3 implementation provided `policy.ts` (`can`, `authorizeProject`, `authorizeScopedResource`) and `SecurityAuditService`. It did not contain separately named `AuthorizationService`, `PermissionPolicy`, `ProjectAccessResolver`, or `ResourceOwnershipResolver` modules described by the C4 contract. C4 adds thin named facades over the existing C3 policy functions; policy decisions remain in `policy.ts`.

## Request checks

1. Authenticate the opaque C1 session cookie on each request.
2. Verify Origin and CSRF token/cookie on mutations.
3. Resolve active Membership role from PostgreSQL; user IDs and roles are never accepted from request bodies.
4. Check role permission for the requested action.
5. Resolve nested resources by both `project_id` and parent identity. Canvas Object upsert additionally rejects an existing ID outside the target project/document.
6. Revalidate and hold the active Session row with `FOR SHARE` for the full Project resource read/write transaction; hold active Membership with `FOR SHARE` through that transaction as well.
7. Append success audit in the write transaction; record denied 404s using the authenticated actor and attempted Project ID when available.

Unknown project and cross-project resource access return indistinguishable 404 responses.

## Role checks exercised

The C4 PostgreSQL test verifies Owner canvas and Asset writes, Admin project settings write and Canvas write denial, Editor Canvas write, Viewer read and write denial, request-body role/userId spoof denial, role downgrade effect, and unauthenticated/expired/revoked Session denial. C3 policy tests separately verify the policy matrix.

## Limits

Endpoint-specific tests do not cover all four roles for every API/resource family. Authorization is server-side; hidden UI controls are only a convenience and are not trusted. Concurrent tests establish the row-lock ordering strategy; already-authorized work may finish before a revocation transaction commits.
