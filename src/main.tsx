import React from 'react'
import { createRoot } from 'react-dom/client'
import { WorkspaceLoading } from './components/ui/workspace-loading'
import './index.css'
import './design-system/tokens.css'
import './components/ui/button.css'
import './home.css'
import './design-system/workspace-glass.css'

const chunkRetryParameter='forgeChunkRetry'
const startupUrl=new URL(location.href)
let chunkRetryAttempted=startupUrl.searchParams.get(chunkRetryParameter)==='1'
if(chunkRetryAttempted){
  startupUrl.searchParams.delete(chunkRetryParameter)
  history.replaceState(history.state,'',startupUrl)
}
window.addEventListener('vite:preloadError',event=>{
  if(chunkRetryAttempted)return
  chunkRetryAttempted=true
  const url=new URL(location.href)
  event.preventDefault()
  url.searchParams.set(chunkRetryParameter,'1')
  location.replace(url.href)
})

const SiteAdminWorkspace=React.lazy(()=>import('./admin/SiteAdminWorkspace'))
const ServerModeWorkspace=React.lazy(()=>import('./server-mode/ServerModeWorkspace'))

type ModuleErrorBoundaryProps={children:React.ReactNode}
type ModuleErrorBoundaryState={failed:false}|{failed:true;network:boolean}
/** Only a chunk that could not be downloaded is a network problem; anything else is a bug in the page. */
const isChunkLoadError=(error:unknown)=>error instanceof Error&&/dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk/i.test(`${error.name} ${error.message}`)
class ModuleErrorBoundary extends React.Component<ModuleErrorBoundaryProps,ModuleErrorBoundaryState>{
  state:ModuleErrorBoundaryState={failed:false}
  static getDerivedStateFromError(error:unknown):ModuleErrorBoundaryState{return{failed:true,network:isChunkLoadError(error)}}
  componentDidCatch(error:unknown,info:React.ErrorInfo){console.error('[workspace] render error',{error,componentStack:info.componentStack})}
  render(){
    if(this.state.failed)return <main className="workspace-route-not-found" role="alert">
      <section>{this.state.network
        ?<><h1>工作区未能载入</h1><p>网络连接中断，请检查后重新载入。</p></>
        :<><h1>工作区出错了</h1><p>页面遇到意外错误，请重新载入。</p></>}
        <button type="button" onClick={()=>location.reload()}>重新载入</button></section>
    </main>
    return this.props.children
  }
}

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

createRoot(document.getElementById('root')!).render(<React.StrictMode><ModuleErrorBoundary><React.Suspense fallback={<WorkspaceLoading/>}>{selected}</React.Suspense></ModuleErrorBoundary></React.StrictMode>)
