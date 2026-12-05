# FORGE AI Design System

## Current product and authority

[Product entry](../../src/main.tsx) mounts [ServerModeWorkspace](../../src/server-mode/ServerModeWorkspace.tsx) at `/` and [SiteAdminWorkspace](../../src/admin/SiteAdminWorkspace.tsx) at `/admin`. Canvas is reached through Server Mode; Local/mock adapters are compatibility and regression boundaries, not a second product workspace.

[AGENTS.md](../../AGENTS.md) governs incremental changes and shadcn/ui for Figma alignment. [PRODUCT.md](../../PRODUCT.md) supplies product purpose, Industrial Creative identity and accessibility goals. [Architecture README](../architecture/README.md) distinguishes current implementation from historical proposals. Its historical brand/gradient guidance is not permission to replace the running palette. Preserve accepted interactions and visuals; resolve a proposed visual change explicitly rather than copying a second token table here.

## Canonical owners

| Concern | Owner | Current contract and exceptions |
| --- | --- | --- |
| Component configuration | [components.json](../../components.json) | shadcn configuration; prefer corresponding shared components for new UI. |
| Foundations | [tokens.css](../../src/design-system/tokens.css) | Runtime semantic colors, typography, spacing, radii, motion and layers; numeric values live here. |
| Style composition | [main.tsx](../../src/main.tsx), [index.css](../../src/index.css), [workspace-glass.css](../../src/design-system/workspace-glass.css) | Entry import order and scoped overrides affect computed appearance; token presence alone does not prove adoption. |
| Button | [button.tsx](../../src/components/ui/button.tsx), [button.css](../../src/components/ui/button.css), [workspace-controls.css](../../src/components/ui/workspace-controls.css) | CVA variants include brand; native button props pass through. Server login still uses ui-button primary; admin refresh uses outline. Legacy selectors intentionally coexist; migration remains a candidate, not completed work. Icon-only controls need accessible names. |
| Modal | [modal.tsx](../../src/components/ui/modal.tsx), [modal.css](../../src/components/ui/modal.css), [dialog-focus.ts](../../src/components/ui/dialog-focus.ts) | Radix dialog/alert shell owns portals, depth, busy dismissal guards, IME/Escape and focus restoration. Canvas asset-save dialogs consume this shell and retain Canvas-specific close handling. Do not build another shared shell from the historical App baseline. |
| Input / Textarea | [text-field.tsx](../../src/components/ui/text-field.tsx), [workspace-controls.css](../../src/components/ui/workspace-controls.css) | Thin native-prop wrappers; callers own labels, validation and errors. Server authentication still uses labeled native inputs. Replacing them requires CSS and behavior comparison. |
| Select | [select.tsx](../../src/components/ui/select.tsx) | Radix keyboard/typeahead; preserve portal ownership inside dialogs. |
| Workflow file size | [workflow-file-size.ts](../../src/presentation/workflow-file-size.ts) | Attached Workflow inputs and committed canvas outputs share the compact byte label. The asset library and upload queue use fixed MB precision. |
| Loading / empty | [workspace-loading.tsx](../../src/components/ui/workspace-loading.tsx), [empty-state.tsx](../../src/components/ui/empty-state.tsx) | WorkspaceLoading is a full-page main/status; EmptyState is content, not loading. Server list loading remains a local status. |
| Feedback | [modal.tsx](../../src/components/ui/modal.tsx), [ServerModeWorkspace](../../src/server-mode/ServerModeWorkspace.tsx), [CanvasWorkspace](../../src/components/canvas/CanvasWorkspace.tsx) | ModalFooter alert/status, authentication errors, pagination retries and Canvas toast have distinct scope and lifetime. No universal feedback owner is claimed. |

## Deliberate boundaries and pending verification

Canvas native selection, paint controls, dragging, viewport geometry and inline editing retain editor-specific event contracts. Native file inputs, Local compatibility readers and actions with different authorization or lifecycle contracts must not be merged by tag or visual similarity. UI and Canvas do not call model providers directly.

Button variant/class coexistence and authentication Input adoption remain open candidates. Before changing either, compare computed styles and idle, hover, focus, disabled, busy and error states. Verify Tab/Shift-Tab, Enter/Space, IME Escape, nested Select dismissal, busy guards and focus return; retain input values on failure. Check PRODUCT desktop targets plus narrow screens, zoom and long errors. Preserve the Industrial Creative baseline and review screenshot differences; source similarity does not establish equivalent UX.

## Evidence boundary

This owner correction changes documentation only. No current browser, keyboard, screen-reader, contrast, responsive or performance acceptance is claimed. It does not complete UI governance. Current UI baseline and the candidates above still require independent verification.

[P06 historical baseline](p06-historical-baseline.md) preserves the old App/Local inventory, screenshot counts, temporary evidence paths and build figures as historical context only. Those measurements and future-shell directions are not current acceptance or implementation instructions.
