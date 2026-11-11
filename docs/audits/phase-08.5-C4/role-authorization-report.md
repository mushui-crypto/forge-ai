# C4 Role Authorization Report

The implementation continues to use the confirmed C2 membership roles and C3 policy matrix without changing those rules.

| Role | PostgreSQL route evidence in C4 | Result |
|---|---|---|
| Owner | Create Project as Owner; read Project/members; Canvas and Asset writes; manage members | Allowed only for matrix permissions |
| Admin | Canvas read; Project settings update; Canvas write denied | Matches settings/member-management boundary |
| Editor | Canvas read/write; write racing with downgrade; subsequent write after Viewer downgrade | Write succeeds before downgrade commits; denied after commit |
| Viewer | Canvas read; Canvas and Project writes denied, including body-supplied `role` and `userId` | Read-only behavior preserved |

C2's PostgreSQL membership suite remains the evidence for membership removal, ownership, invitation, and complete membership rules. C4 additionally verifies Session expiry and logout/revocation rejection on business requests. No successful operation trusts request-body identity or role fields.

Permission checks remain server-side; UI state is not treated as authorization evidence.
