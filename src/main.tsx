import React from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './design-system/tokens.css'
import './components/ui/button.css'
import './home.css'
import './design-system/workspace-glass.css'

const SiteAdminWorkspace = React.lazy(() => import('./admin/SiteAdminWorkspace'))
const ServerModeWorkspace = React.lazy(() => import('./server-mode/ServerModeWorkspace'))

/** Product routing is intentionally Server Mode only. Keep invitation parameters, but remove retired mode switches. */
function normalizeProductUrl(){
 if(/^\/admin\/?$/.test(location.pathname))return
 const url=new URL(location.href)
 const retired=['mode','phase03','forge-reset'].filter(key=>url.searchParams.has(key))
 if(!retired.length)return
 retired.forEach(key=>url.searchParams.delete(key))
 history.replaceState(history.state,'',url)
}

normalizeProductUrl()
const selected = /^\/admin\/?$/.test(location.pathname) ? <SiteAdminWorkspace/>
  : location.pathname === '/' ? <ServerModeWorkspace/>
    : <main className="workspace-route-not-found"><section><h1>找不到页面</h1><a href="/">返回工作台</a></section></main>

createRoot(document.getElementById('root')!).render(<React.StrictMode><React.Suspense fallback={<main role="status" aria-live="polite">正在载入工作区…</main>}>{selected}</React.Suspense></React.StrictMode>)
