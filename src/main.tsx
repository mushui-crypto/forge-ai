import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import {ServiceProvider} from './app/providers/ServiceProvider'
import {ProjectProvider} from './app/providers/ProjectProvider'
import {ProjectGate} from './app/providers/ProjectGate'
import {RecoveryProvider} from './app/providers/RecoveryProvider'
const Phase03 = React.lazy(() => import('./phase03/Phase03'))
const LegacyResetPanel = import.meta.env.DEV ? React.lazy(() => import('./app/dev-tools/LegacyResetPanel')) : null
import './index.css'
import './design-system/tokens.css'
import './home.css'

createRoot(document.getElementById('root')!).render(<React.StrictMode><ServiceProvider><React.Suspense fallback={<main role="status" aria-live="polite">正在载入工作区…</main>}>{LegacyResetPanel && new URLSearchParams(location.search).has('forge-reset') ? <LegacyResetPanel /> : new URLSearchParams(location.search).has('phase03') ? <Phase03 /> : <ProjectProvider><RecoveryProvider><ProjectGate><App /></ProjectGate></RecoveryProvider></ProjectProvider>}</React.Suspense></ServiceProvider></React.StrictMode>)
