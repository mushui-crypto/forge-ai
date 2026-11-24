import './workspace-loading.css'

export function WorkspaceLoading() {
  return <main className="server-canvas-loading">
    <div className="server-canvas-loading-indicator" role="status">
      <img src="/assets/forge-mark.svg?v=d578c96" alt=""/>
      <span className="server-canvas-loading-track" aria-hidden="true"/>
      <span>正在载入工作区…</span>
    </div>
  </main>
}
