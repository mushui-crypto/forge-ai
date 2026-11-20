import { useState, type ReactNode } from 'react'
import { Dialog } from 'radix-ui'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { GameEngineStarter } from './GameEngineStarter'

const oldCityProject = '32170d2a-cea8-4cb1-9aad-de7e926c4083'

const screenshots = [
  { src: '/assets/concept/gate.png', caption: '旧城入口' },
  { src: '/assets/concept/tower.png', caption: '钟楼远景' },
  { src: '/assets/concept/guard.png', caption: '巡夜人' },
  { src: '/assets/concept/ashfall.png', caption: '灰烬谷' },
  { src: '/assets/concept/forest.png', caption: '城外密林' },
  { src: '/assets/concept/forest-01.png', caption: '林间小径' },
  { src: '/assets/concept/rock.png', caption: '山路地形' },
  { src: '/assets/concept/nomad.png', caption: '旅人' },
  { src: '/assets/concept/spear.png', caption: '巡夜长矛' },
  { src: '/assets/concept/bronze.png', caption: '青铜遗物' },
]

type ProjectGameOverviewProps = {
  projectId: string
  name: string
  description?: string
  visualStyle?: string
  editAction?: ReactNode
  actions?: ReactNode
  dashboard?: ReactNode
}

export function ProjectGameOverview({ projectId, name, description, visualStyle, editAction, actions, dashboard }: ProjectGameOverviewProps) {
  const [screenshot, setScreenshot] = useState<(typeof screenshots)[number] | null>(null)
  const isDemo = projectId === oldCityProject
  const gameName = isDemo ? '旧城巡夜' : name

  return (
    <section className="server-game-overview" data-demo={isDemo} aria-label="游戏介绍">
      {isDemo && <div className="server-game-hero">
        <img className="server-game-cover" src="/assets/concept/ashfall.png" alt="《旧城巡夜》主视觉" />
      </div>}
      <div className="server-game-info">
        <div className="server-game-intro">
          <header className="server-game-info-heading">
            <h2>项目信息</h2>
            {editAction}
          </header>
          {isDemo && <span className="server-game-demo">演示资料</span>}
          <h3 className="server-game-wordmark">{gameName}</h3>
          {isDemo && <p className="server-game-genre">叙事冒险 · 暗黑奇幻 · 单人</p>}
          {(description || isDemo) && <p className="server-game-description">{description || '夜幕降临后，旧城只剩钟楼还亮着灯。你将沿着最后一班巡夜路线，探索封闭的街区，从地标和居民的对白中拼凑出城门关闭的真相。'}</p>}
          {visualStyle && <p className="server-game-genre">{visualStyle}</p>}
        </div>
        {actions}
      </div>

      <GameEngineStarter key={projectId} projectId={projectId} />
      {dashboard}
      {isDemo && <section className="server-game-gallery" aria-labelledby="game-screenshots-heading">
        <h2 id="game-screenshots-heading">游戏截图</h2>
        <Dialog.Root open={!!screenshot} onOpenChange={open => { if (!open) setScreenshot(null) }}>
          <div className="server-game-screenshots">
            {screenshots.map(scene => <Dialog.Trigger asChild key={scene.src}>
              <button type="button" onClick={() => setScreenshot(scene)}>
                <img src={scene.src} alt="" loading="lazy" />
                <span>{scene.caption}</span>
              </button>
            </Dialog.Trigger>)}
          </div>
          <Dialog.Portal>
            <Dialog.Overlay className="server-project-overlay" />
            <Dialog.Content className="server-project-dialog server-game-lightbox" aria-describedby={undefined}>
              <header className="server-card-head">
                <Dialog.Title>{screenshot?.caption}</Dialog.Title>
                <Dialog.Close asChild><Button variant="outline" className="ui-button" aria-label="关闭截图"><X size={16} /></Button></Dialog.Close>
              </header>
              {screenshot && <img src={screenshot.src} alt={screenshot.caption} />}
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </section>}
    </section>
  )
}
