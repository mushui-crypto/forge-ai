import type { ReactNode } from 'react'
import { useProjects } from './ProjectProvider.tsx'

export function ProjectGate({ children }: { children: ReactNode }) {
  const state = useProjects()
  if (state.status === 'loading') return <main className="panel panel-body" role="status">正在读取项目…</main>
  return children
}
