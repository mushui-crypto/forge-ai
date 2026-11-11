# ADR-002: Server Agent Tool Contract Extensions

**Status: Accepted — approved by the product owner on 2026-11-11.**

## Context

The frozen P08 `PlannedTool` type and `validateToolInput` currently define five tool IDs: `project_context.get`, `canvas.list`, `asset.list`, `canvas_object.create_text`, and `asset_specification.create`. P08.5-D asks the Server Mode runtime to add Workflow and Material queries, Canvas Object update, and separate Asset, AssetVersion, and Material Reference creation tools. These IDs cannot be represented or schema-validated by the current contract without changing it.

## Proposal

Keep existing Local Mode plans and tool IDs unchanged. Add a versioned Server Mode tool schema (`serverToolSchemaVersion: 1`) with an explicit additive ID set and JSON Schemas for:

- `workflow.query`
- `material.query`
- `canvas_object.update`
- `asset.create`
- `asset_version.create`
- `material_reference.create`

Persist the server schema version and validated tool payload with every plan and Invocation. Resolve each ID only through Server Tool Registry and existing authorized Domain Services. Do not expose direct SQL or object-store operations. Keep generated-file creation behind E StorageService. Reject unknown IDs and mismatched schema versions. Existing P08 plans remain readable and executable through their current validator.

## Consequences

- Additive database JSON payloads do not require rewriting historical plans; a new SQL migration is needed only if a relational index or constraint is later required.
- The plan-generation schema and server registry must agree on the versioned IDs.
- Local Mode remains independent and does not gain these Server-only tools.
- Implementation is authorized only as this additive Server Mode boundary. Existing P08 types, validators, Local Registry, and Local plans remain unchanged.

## Alternatives considered

- Editing the existing P08 `PlannedTool` union in place: rejected because it silently changes a frozen contract and couples Server-only tools to Local Mode.
- Accepting arbitrary tool IDs in Server Mode: rejected because it weakens schema validation and persisted plan compatibility.
