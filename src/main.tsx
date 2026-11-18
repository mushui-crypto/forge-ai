import React from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './design-system/tokens.css'
import './components/ui/button.css'
import './home.css'
import './design-system/workspace-glass.css'

const SiteAdminWorkspace = React.lazy(() => import('./admin/SiteAdminWorkspace'))
const LocalWorkspace = React.lazy(() => import('./app/LocalWorkspace'))
const ServerModeWorkspace = React.lazy(() => import('./server-mode/ServerModeWorkspace'))
const Phase03 = React.lazy(() => import('./phase03/Phase03'))
const LegacyResetPanel = import.meta.env.DEV ? React.lazy(() => import('./app/dev-tools/LegacyResetPanel')) : null
const params=new URLSearchParams(location.search)
const selected = /^\/admin\/?$/.test(location.pathname) ? <SiteAdminWorkspace/> : (import.meta.env.VITE_FORGE_CLOUD_ONLY==='true'||params.get('mode')==='server') ? <ServerModeWorkspace/> : LegacyResetPanel&&params.has('forge-reset') ? <LegacyResetPanel/> : params.has('phase03') ? <Phase03/> : <LocalWorkspace/>

createRoot(document.getElementById('root')!).render(<React.StrictMode><React.Suspense fallback={<main role="status" aria-live="polite">正在载入工作区…</main>}>{selected}</React.Suspense></React.StrictMode>)
