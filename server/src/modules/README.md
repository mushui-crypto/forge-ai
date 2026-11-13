# API module boundaries

This phase registers only infrastructure routes. The following names reserve future domain seams; they do not expose business APIs yet:

- Project / Context
- Canvas
- Asset / AssetVersion / Material
- Agent / Task / TaskRun
- Workflow
- Review
- Export
- Model calls run through the authenticated Server Agent Runtime and its TokenBox adapter. The legacy `/api/ai/*` gateway is not mounted.

Each future module should register route handlers in the API router and call an application Service. Route handlers must not access IndexedDB/PostgreSQL/object storage directly. Identity and Permission are middleware/policy seams, not implemented authentication in this phase.
