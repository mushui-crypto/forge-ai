# P06 historical baseline (archived)

Historical record only. App/Local consumers, future extraction directions, measurements and acceptance claims below describe the P06-era implementation, not current product routes or acceptance. Temporary /tmp evidence may no longer exist. For current owners see [design system](README.md).

# FORGE AI Design System · P06

## Baseline and constraints

The current product is a dark Industrial Creative prototype. P06 is incremental: old CSS variables (`--bg`, `--panel`, `--raised`, `--line`, `--muted`, `--orange`, `--cyan`, `--violet`) and page-local styles remain valid during migration. The new semantic tokens live in `src/design-system/tokens.css`; they do not rewrite legacy colors globally. New shared UI should use semantic tokens. Screen-specific art, canvas selection/handles, and Phase 04 graph geometry stay locally owned.

Audit covered `src/index.css`, Tailwind v4 imports, CSS variables, Button/Select, app dialogs/toasts, Agent workspace, P05 execution model, canvas, Phase 03/04 and Community CSS. There is no separate Tailwind config or theme provider. Existing Radix Select is reused. App and canvas use custom dialogs; App has keyboard/focus handling, canvas-specific modal behavior is a follow-up item. Toast implementations are local.

## Component inventory

| Component | Existing location | Duplicate implementations | Current issue | P06 direction |
|---|---|---|---|---|
| Button | `components/ui/button.tsx`, `.ui-button` in `index.css` | App, Agent, Phase 03/04, Community, Canvas wrappers | CVA Button and legacy CSS API coexist | Keep CVA and legacy classes; new code uses Button variants, migrate by feature |
| Select | `components/ui/select.tsx` | Native/local selectors in legacy screens | Radix styling is colocated with global CSS | Keep Radix wrapper; migrate new forms to it |
| Dialog | App, Canvas, Community, Phase 03/04 | Several separate overlays | Different focus/Escape behavior | App implementation is baseline; factor shared shell after interaction-specific review |
| Toast / Alert | App, Canvas, Community, Agent notices | Multiple local feedback patterns | Inconsistent semantics and lifetimes | Standardize on shared accessible live region in next batch |
| Panel | `.panel`, `.panel-head`, `.panel-body` in `index.css` | Page-specific panel wrappers | Shared visual class, no typed API | Added `Panel`, `PanelHeader`, `PanelContent`, `PanelTitle`; legacy class names retained |
| Status / Badge | App `StatusBadge`, Agent `TaskStatus`, page CSS | Agent, P04, asset review, workflow | P05 statuses and legacy labels differ | Added shared `StatusBadge`; Agent maps legacy view status to P05 status key |
| AssetCard | App and Community/Canvas | Similar content cards with distinct actions | Not yet proven to share the same interaction contract | Keep page variants until props and workflows are reconciled |
| WorkflowNode | `phase04/Phase04.tsx` and CSS | No second graph editor | Geometry and drag/edge behavior are sensitive | Keep Phase 04 local; use semantic tokens only in a later focused pass |
| Sidebar / Topbar | App shell in `App.tsx` + `index.css` | Phase 03/04/Community own shell | Different navigation contexts are intentional | Do not merge shells; normalize token usage gradually |

## Page visual and responsive audit

Baseline and post-change snapshots were captured for Dashboard, Projects, Context, Creative, Canvas, Assets, Workflow, Review, Export, Community, Phase 03, and Phase 04 at 1440, 1280, 1024, 800, and 390 CSS px. Of 60 viewport checks, 59 had no horizontal overflow. Phase 04 at 1024px reports document width 1035px (+11px); this reproduces after the token/Panel changes and is a known graph/editor compact-width issue. Do not solve it by shrinking nodes. The current page designs intentionally vary: app shell pages share navigation and panels; Agent adds three-column task/preview/execution workspace; Canvas owns a full-height editing surface; Phase 03 is a standalone prototype; Phase 04 is a node editor; Community is a content feed. These differences should remain.

The DOM audit found four unlabeled icon-only buttons on Creative at every tested width. Audit scripts are temporary in `/tmp/forge-p06-audit.mjs`; screenshots and measurements are in `/tmp/forge-p06-baseline/` and are not product artifacts.

| Page group | Existing strengths | Follow-up |
|---|---|---|
| App shell: Dashboard, Projects, Context, Assets, Review, Export, Workflow | Shared sidebar/topbar/panel foundation, no baseline overflow | Replace repeated status and feedback patterns progressively |
| Creative / Agent | P05 task model and compact preview are present | Name four icon-only controls; preserve preview priority |
| Canvas | Dedicated canvas, undo/history and selection behavior | Keep canvas-local styles and pointer geometry isolated |
| Phase 03 | Distinct standalone concept page | Leave page-specific CSS while token adoption is evaluated |
| Phase 04 | Advanced editor remains independent, desktop graph intact | 11px overflow at 1024; add compact editor controls and recheck |
| Community | Distinct creator feed and local interaction patterns | Align shared feedback/controls without merging its visual hierarchy |

## Token reference

`src/design-system/tokens.css` defines brand colors, semantic surface/text/state colors, typography, 4px spacing steps, radii, shadows, motion, and layer levels. Exact brand colors: Graphite Black `#0B0F14`, Carbon Panel `#141B22`, Forge Orange `#F08A3C`, Digital Cyan `#39C6D6`, Creative Violet `#9476F6`. English/display text uses Oxanium; Chinese prioritizes PingFang SC with Noto/system fallback. Respect `prefers-reduced-motion`.

Token adoption is intentionally staged. A whole-app replacement of 185 observed literal colors in one pass would create visual regressions and ignores intentionally different art/editor colors. P06 should migrate semantic surfaces by component, checking snapshots after each group.

## Shared component API

### `StatusBadge`

`<StatusBadge status="running" />` maps P05 task/run values to a localized label and tone. Accepts optional `label`, `tone`, and `className` for legacy display language; it does not read a store. Unknown values use neutral tone and remain visible as text. Tones are neutral, planning, running, paused, approval, success, warning, danger, and info. Status always includes a text label and a visible mark, so color is not the only cue.

### `Panel` family

`Panel`, `PanelHeader`, `PanelContent`, and `PanelTitle` provide typed HTML attribute forwarding and `className` extension. They retain `.panel`, `.panel-head`, `.panel-body` for current layouts. Use semantic heading order in callers; do not use Panel as a state container.

### Existing `Button` and `Select`

Button uses CVA variants (`default`, `destructive`, `outline`, `secondary`, `ghost`, `link`) and sizes (`xs`, `sm`, `default`, `lg`, icon sizes). Existing `.ui-button` classes remain supported. Icon-only buttons must set `aria-label`. Select is Radix-backed and keeps keyboard/typeahead behavior.

### `InlineName`

Use `InlineName` from `components/ui/inline-name.tsx` for single-line labels that users rename in place. Pass the saved name as `value` in both states and provide `edit` with `label`, `onCommit`, and `onCancel` while editing. The input shares the label’s typography and text alignment, with a 1 px inset border on focus. Enter saves, Escape cancels, and blur saves by default. Set `commitOnBlur: false` for a surface with explicit save and cancel actions.

Use `fill` for panel titles with a bounded width. Canvas labels fit the text and resize horizontally as the user types. Pass `selected` to show the selection background in the same title area.

## Incremental migration plan

| Batch | Scope | Status |
|---|---|---|
| 1 | Semantic Design Tokens with legacy aliases retained | Complete |
| 2 | Button/Input/Select/Tabs/Dialog/Toast | In progress: existing Button/Select retained; Dialog and Toast harmonization pending |
| 3 | Card/Panel/sidebar/layout | In progress: typed Panel family added; shell migration pending |
| 4 | Agent/Task/Workflow | In progress: Agent TaskStatus uses shared P05-aware badge; other modules pending |
| 5 | Asset/Game/Review | Pending interaction contract inventory |
| 6 | Page-by-page migration and visual review | Pending; no bulk CSS replacement |

## Acceptance notes

- Desktop targets: 1440 and 1280; compact checks: 1024, 800, 390.
- Baseline width check: 59/60 clean; Phase 04 1024 overflow +11px.
- Focus styling exists globally; reduced-motion rules exist globally and tokens honor the preference.
- App-level modal has focus/Escape handling. Canvas/community/Phase04 overlays require focused keyboard/focus audit before extraction.
- Four unlabeled icon-only controls on Creative require labels.
- WCAG contrast has not yet been measured systematically; token colors are semantic foundations, not a completed AA certification.
- Initial P06/P07 baseline main chunk was about 571 kB. Canvas, Community, and Phase 03 are now lazy-loaded alongside Phase 04; the current build emits a 465.10 kB main JS chunk (143.97 kB gzip) plus separate Canvas, Community, Phase 03, and Phase 04 chunks. The >500 kB warning is cleared.
- No real AI or backend integration was added.
