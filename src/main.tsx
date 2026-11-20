import React from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './design-system/tokens.css'
import './components/ui/button.css'
import './home.css'
import './design-system/workspace-glass.css'

const SiteAdminWorkspace = React.lazy(() => import('./admin/SiteAdminWorkspace'))
const ServerModeWorkspace = React.lazy(() => import('./server-mode/ServerModeWorkspace'))
const selected = /^\/admin\/?$/.test(location.pathname) ? <SiteAdminWorkspace/> : <ServerModeWorkspace/>

createRoot(document.getElementById('root')!).render(<React.StrictMode><React.Suspense fallback={<main role="status" aria-live="polite">正在载入工作区…</main>}>{selected}</React.Suspense></React.StrictMode>)
