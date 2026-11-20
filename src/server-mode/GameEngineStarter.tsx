import { useEffect, useId, useRef, useState } from 'react'
import { Download } from 'lucide-react'
import { apiClient } from '@/api/client'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import { findGameEngine, gameEngines, type GameEngine } from '@/game-engines/catalog'
import './game-engine-starter.css'

const engineOptions = gameEngines.map(engine => ({ value: engine.id, label: engine.name }))

export function GameEngineStarter({ projectId }: { projectId: string }) {
  const titleId = useId()
  const [engine, setEngine] = useState<GameEngine>(gameEngines[0])
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const download = useRef<AbortController | null>(null)

  useEffect(() => () => download.current?.abort(), [])

  async function downloadStarter() {
    if (download.current) return
    const controller = new AbortController()
    download.current = controller
    setPending(true)
    setError('')
    try {
      const file = await apiClient.download(`/api/v1/projects/${encodeURIComponent(projectId)}/game-engines/${engine.id}/starter`, controller.signal, 'application/zip')
      if (controller.signal.aborted) return
      const url = URL.createObjectURL(file.blob)
      const link = document.createElement('a')
      link.href = url
      link.download = file.fileName
      document.body.append(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch {
      if (!controller.signal.aborted) setError('工程下载失败，请重试。')
    } finally {
      download.current = null
      if (!controller.signal.aborted) setPending(false)
    }
  }

  return (
    <section className="game-engine-starter" aria-labelledby={titleId}>
      <div className="game-engine-starter-heading">
        <h2 id={titleId}>游戏工程</h2>
        <span>{engine.targetLabel} · 本机构建</span>
      </div>
      <div className="game-engine-starter-controls">
        <Select label="游戏引擎" appearance="workspace" options={engineOptions} value={engine.id} disabled={pending}
          onValueChange={id => {
            const selected = findGameEngine(id)
            if (selected) setEngine(selected)
            setError('')
          }}/>
        <Button type="button" variant="outline" className="ui-button" onClick={() => void downloadStarter()} disabled={pending}>
          <Download size={16} aria-hidden="true" />
          {pending ? '正在下载…' : '下载起步工程'}
        </Button>
      </div>
      {error && <p className="server-error" role="alert">{error}</p>}
      <span className="sr-only" role="status">{pending ? '正在下载起步工程' : ''}</span>
    </section>
  )
}
