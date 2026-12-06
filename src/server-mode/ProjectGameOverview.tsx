import {ModalDialog, ModalHeader, ModalBody} from '@/components/ui/modal'
import { useState, type ComponentProps, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ProjectTextPreview } from './ProjectTextPreview'
import { ProjectDashboard } from './ProjectDashboard'
import type { ProjectContext } from '@/infrastructure/repository/domain'

const oldCityProject = '32170d2a-cea8-4cb1-9aad-de7e926c4083'

const screenshots = [
  { src: '/assets/concept/ashfall.png', caption: '灰烬谷' },
  { src: '/assets/concept/gate.png', caption: '旧城入口' },
  { src: '/assets/concept/tower.png', caption: '钟楼远景' },
  { src: '/assets/concept/guard.png', caption: '巡夜人' },
  { src: '/assets/concept/forest.png', caption: '城外密林' },
  { src: '/assets/concept/forest-01.png', caption: '林间小径' },
  { src: '/assets/concept/rock.png', caption: '山路地形' },
  { src: '/assets/concept/nomad.png', caption: '旅人' },
  { src: '/assets/concept/spear.png', caption: '巡夜长矛' },
  { src: '/assets/concept/bronze.png', caption: '青铜遗物' },
]

type ProjectGameOverviewProps = {
  projectId: string
  context?: Pick<ProjectContext, 'description' | 'visualStyle' | 'constraints'> | null
  updatedAt: string
  onNavigate: ComponentProps<typeof ProjectDashboard>['onNavigate']
  editAction?: ReactNode
  actions?: ReactNode
}

export function ProjectGameOverview({ projectId, context, updatedAt, onNavigate, editAction, actions }: ProjectGameOverviewProps) {
  const [slide, setSlide] = useState(0)
  const screenshot = screenshots[slide]!
  const changeSlide = (offset: number) => setSlide(current => (current + offset + screenshots.length) % screenshots.length)
  const isDemo = projectId === oldCityProject

  const information = (
    <section className="server-card server-game-info" aria-labelledby="project-info-heading">
      <header className="server-game-info-heading">
        <h2 id="project-info-heading">项目信息</h2>
        {editAction}
      </header>
      <div className="server-game-intro">
        {isDemo && <span className="server-game-demo">演示资料</span>}
        {isDemo && <h3 className="server-game-wordmark">旧城巡夜</h3>}
        {isDemo && <p className="server-game-genre">叙事冒险 · 暗黑奇幻 · 单人</p>}
        {context || isDemo ? <dl>
          <ProjectTextPreview label="项目描述" text={context?.description || (isDemo ? '夜幕降临后，旧城只剩钟楼还亮着灯。你将沿着最后一班巡夜路线，探索封闭的街区，从地标和居民的对白中拼凑出城门关闭的真相。' : '')} />
          {context && <>
            <ProjectTextPreview label="视觉风格" text={context.visualStyle} />
            <ProjectTextPreview label="创作约束" text={context.constraints.join('\n')} />
          </>}
        </dl> : <p>暂无项目资料</p>}
        {context && !isDemo && !context.description && !context.visualStyle && context.constraints.length === 0 && (
          <p className="server-note">可在 Game Director 生成基础设定后一键同步到此处，或点击右上角「编辑」手动填写。</p>
        )}
      </div>
      {actions}
    </section>
  )

  const gallery = (
    <section className="server-card server-game-gallery" aria-labelledby="game-screenshots-heading">
      <h2 id="game-screenshots-heading">游戏截图</h2>
      {isDemo ? <>
        <ModalDialog size="xl" contentClassName="server-project-dialog server-game-lightbox" trigger={<button type="button" className="server-game-slide" aria-label={`放大截图：${screenshot.caption}`}>
          <img src={screenshot.src} alt="" loading="lazy" />
        </button>}>
          <ModalHeader title={screenshot.caption} className="server-card-head" closeLabel="关闭截图"/>
          <ModalBody>
            <img src={screenshot.src} alt={screenshot.caption} />
          </ModalBody>
        </ModalDialog>
        <div className="server-game-slide-controls">
          <Button type="button" variant="ghost" size="icon-sm" aria-label="上一张截图" onClick={() => changeSlide(-1)}><ChevronLeft aria-hidden="true" /></Button>
          <p role="status"><span>{screenshot.caption}</span><span>{slide + 1} / {screenshots.length}</span></p>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="下一张截图" onClick={() => changeSlide(1)}><ChevronRight aria-hidden="true" /></Button>
        </div>
      </> : <p>暂无游戏截图</p>}
    </section>
  )

  return <ProjectDashboard projectId={projectId} updatedAt={updatedAt} onNavigate={onNavigate} information={information} screenshots={gallery} />
}
