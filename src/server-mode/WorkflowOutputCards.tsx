import { ArtifactReaderPanel } from '@/components/artifact/ArtifactReader'
import {EmptyState} from '@/components/ui/empty-state'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { FileImage } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { apiClient, ApiClientError } from '@/api/client'
import { Select } from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import { OutputCardAssetDialog } from './OutputCardAssetDialog'
import './workflow-output-cards.css'

export type OutputCandidate = {
  executionId: string | null
  outputId: string
  dataType?: string
  mediaType?: string
}
type Card = { id: string; name: string; draftRevision: number; latestConfirmedVersion: number }
type Draft = Card & { items: OutputCandidate[] }
type Version = { version: number; sourceDraftRevision: number }
type Snapshot = Version & { items: OutputCandidate[] }
type Page<T> = { items: T[]; nextAfter: string | number | null }
type Content = { value?: unknown; mediaType?: string; content?: string }
type ApiPath = `/api/v1/${string}`

function useContent(path: ApiPath, enabled: boolean, attempt: number) {
  const [state, setState] = useState<{ path: ApiPath; attempt: number; value?: Content; failed?: boolean }>()
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    void apiClient.get<Content>(path, controller.signal).then(value => {
      if (!controller.signal.aborted) setState({ path, attempt, value })
    }).catch(() => {
      if (!controller.signal.aborted) setState({ path, attempt, failed: true })
    })
    return () => controller.abort()
  }, [path, enabled, attempt])
  return state?.path === path && state.attempt === attempt ? state : undefined
}

export function OutputPreview({ path, item, index, onRemove, actions, version, label = `结果 ${index + 1}`, triggerLabel, thumbnail, text, inlineContent, onSelect, selected }: {
  path: ApiPath; item: OutputCandidate; index: number; version?:number; onRemove?: () => void; actions?: ReactNode
  label?: string; triggerLabel?: string; thumbnail?: ReactNode; text?: string; inlineContent?: boolean; onSelect?: () => void; selected?: boolean
}) {
  const element = useRef<HTMLLIElement>(null)
  const [visible, setVisible] = useState(false)
  const [open, setOpen] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [summaryAttempt, setSummaryAttempt] = useState(0)
  useEffect(() => {
    if (!element.current) return
    if (!window.IntersectionObserver) {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect()
        setVisible(true)
      }
    })
    observer.observe(element.current)
    return () => observer.disconnect()
  }, [])
  const sharedContent = inlineContent === true && thumbnail === undefined
  const summary = useContent(inlineContent ? path : `${path}?preview=true`, (visible || sharedContent && open) && thumbnail === undefined, summaryAttempt)
  const detail = useContent(path, open && text === undefined && !sharedContent, attempt)
  const full = sharedContent ? summary : detail
  const outputText=text??(typeof full?.value?.value==='string'?full.value.value:undefined)
  const textual=text!==undefined||item.dataType==='text@1'||item.mediaType?.startsWith('text/')
  const retryFull = () => sharedContent ? setSummaryAttempt(value => value + 1) : setAttempt(value => value + 1)
  function renderContent(value: Content, thumbnail: boolean) {
    if (value.content && value.mediaType && ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(value.mediaType)) {
      return <img src={`data:${value.mediaType};base64,${value.content}`} alt={thumbnail ? '' : label} />
    }
    const content=typeof value.value==='string'?value.value||'空文本':
      value.value===undefined?'暂无可预览内容':JSON.stringify(value.value)
    return thumbnail ? <span className="output-card-excerpt">{content}</span> : <p className="output-card-full-text">{content}</p>
  }
  return <li className="output-card-item" ref={element}>
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button type="button" className="output-card-preview" aria-label={triggerLabel ?? `预览${label}`} aria-pressed={onSelect?selected:undefined}
          onClick={onSelect?event=>{event.preventDefault();onSelect()}:undefined}>
          {thumbnail ?? (summary?.value ? renderContent(summary.value, true) : <>
            {(item.mediaType?.startsWith('image/') || item.dataType === 'material.image@1') && <FileImage aria-hidden="true" size={18} />}
            {(summary?.failed || !triggerLabel) && <span>{summary?.failed ? '预览读取失败' : '正在加载预览…'}</span>}
          </>)}
          {triggerLabel && <span>{triggerLabel}</span>}
        </button>
      </Dialog.Trigger>
      {open&&textual?<ArtifactReaderPanel title={label}
        content={outputText===undefined?undefined:{reference:{kind:'output',path},title:label,version,text:outputText}}>
        {full?.failed?<div><p role="alert">读取原结果失败。</p><Button onClick={retryFull}>重试</Button></div>:<p role="status">正在读取原结果…</p>}
      </ArtifactReaderPanel>:!textual&&<Dialog.Portal>
        <Dialog.Overlay className="server-project-overlay" />
        <Dialog.Content className="server-card server-project-dialog output-card-dialog output-card-scroll-dialog" aria-describedby={undefined}>
          <header className="output-card-dialog-header">
            <Dialog.Title>{label}</Dialog.Title>
            <Dialog.Close asChild><Button className="ui-button">关闭</Button></Dialog.Close>
          </header>
          <div className="output-card-dialog-body" role="region" aria-label="原结果" tabIndex={0}>
            {text !== undefined ? renderContent({ value: text }, false) : full?.value ? renderContent(full.value, false) : full?.failed
              ? <div><p role="alert">读取原结果失败。</p><Button className="ui-button" onClick={retryFull}>重试</Button></div>
              : <p role="status">正在读取原结果…</p>}
          </div>
        </Dialog.Content>
      </Dialog.Portal>}
    </Dialog.Root>
    {summary?.failed && <Button className="ui-button" onClick={() => setSummaryAttempt(value => value + 1)}>重试预览</Button>}
    {actions}
    {onRemove && <Button className="ui-button" aria-label={`从 Output 移除${label}`} onClick={onRemove}>移除</Button>}
  </li>
}

async function downloadOutput(path: ApiPath, mime: string) {
  const file = await apiClient.download(path, undefined, mime)
  const url = URL.createObjectURL(file.blob)
  const link = document.createElement('a')
  link.href = url
  link.download = file.fileName
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function WorkflowOutputCards({ projectPath, userId, initialCardId }: { projectPath: string; userId: string; initialCardId?:string }) {
  const root = `${projectPath}/workflows/output-cards` as ApiPath
  const [cards, setCards] = useState<Card[]>([])
  const [cardId, setCardId] = useState(initialCardId ?? '')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [name, setName] = useState('')
  const [history, setHistory] = useState<Page<Version> | null>(null)
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [confirmedDraft, setConfirmedDraft] = useState<number>()
  const [busy, setBusy] = useState(false)
  const [exportIds, setExportIds] = useState<string[]>([])
  const [deliveryError, setDeliveryError] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [reload, setReload] = useState(0)
  const lock = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const items: Card[] = []
        let after: Page<Card>['nextAfter'] = null
        do {
          const response: Page<Card> = await apiClient.get<Page<Card>>(
            `${root}${after === null ? '' : `?after=${encodeURIComponent(after)}`}`, controller.signal,
          )
          items.push(...response.items)
          after = response.nextAfter
        } while (after !== null && !controller.signal.aborted)
        if (!controller.signal.aborted) {
          setCards(items)
          setCardId(current => current || items.at(0)?.id || '')
        }
      } catch {
        if (!controller.signal.aborted) setError('读取 Output Card 失败。')
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    void load()
    return () => controller.abort()
  }, [root, reload])

  useEffect(() => {
    if (!cardId || draft?.id === cardId) return
    const controller = new AbortController()
    void apiClient.get<Draft>(`${root}/${encodeURIComponent(cardId)}`, controller.signal).then(value => {
      if (!controller.signal.aborted) setDraft(value)
    }).catch(() => {
      if (!controller.signal.aborted) setError('读取草稿失败。')
    })
    return () => controller.abort()
  }, [root, cardId, draft, reload])

  async function perform(work: () => Promise<void>, onError?: (error: unknown) => void) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    setStatus('')
    try { await work() }
    catch (cause) {
      if (onError) onError(cause)
      else setError(cause instanceof ApiClientError && cause.code === 'DRAFT_REVISION_CONFLICT'
        ? '草稿已在其他位置更新。刷新卡片后可以重新提交，已选结果会保留。'
        : '操作失败，请重试。')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  const current = draft?.id === cardId ? draft : null
  const cardPath = `${root}/${encodeURIComponent(cardId)}` as ApiPath
  async function save(items: OutputCandidate[], message: string) {
    if (!current) return
    const updated = await apiClient.patch<Draft>(`${cardPath}/draft`, {
      expectedDraftRevision: current.draftRevision,
      items: items.map(({ executionId, outputId }) => ({ executionId, outputId })),
    })
    setDraft(updated)
    setStatus(message)
  }

  function showVersion(version: Snapshot | null) {
    setSnapshot(version)
    setDeliveryError('')
    setExportIds([])
  }

  function deliver(path: ApiPath, mime: string) {
    setDeliveryError('')
    void perform(async () => {
      await downloadOutput(path, mime)
      setStatus('已开始下载')
    }, cause => setDeliveryError(cause instanceof ApiClientError && cause.code === 'ZIP_LIMIT'
      ? 'ZIP 超过 128 MiB，请减少勾选。' : '下载失败，请重试。'))
  }

  async function loadHistory(after?: number | string) {
    const page = await apiClient.get<Page<Version>>(`${cardPath}/versions${after ? `?after=${after}` : ''}`)
    setHistory(after ? { ...page, items: [...(history?.items ?? []), ...page.items] } : page)
  }

  return <>
    <section className="output-card-panel" aria-label="Output Card" aria-busy={busy || loading}>
      <header className="output-card-header project-module-header">
        <h2>Output</h2>
        <div className="output-card-toolbar">
          {cards.length > 0 && <Select label="选择 Output 卡片" value={cardId} disabled={busy} onValueChange={id => {
            setCardId(id)
            setDraft(null)
            setHistory(null)
            showVersion(null)
            setConfirmedDraft(undefined)
            setError('')
            setStatus('')
          }} options={cards.map(card=>({value:card.id,label:card.name}))}/>}
          <form className="output-card-toolbar output-card-create" onSubmit={event => {
            event.preventDefault()
            void perform(async () => {
              const card = await apiClient.post<Draft>(root, { name: name.trim() })
              setCards(previous => [...previous, card])
              setDraft(card)
              setCardId(card.id)
              showVersion(null)
              setHistory(null)
              setConfirmedDraft(undefined)
              setName('')
            })
          }}>
            <input aria-label="卡片名称" placeholder="卡片名称" value={name} maxLength={160} disabled={busy || loading} onChange={event => setName(event.target.value)} />
            <Button className="ui-button primary" type="submit" disabled={busy || loading || !name.trim()}>新建卡片</Button>
          </form>
        </div>
      </header>
      {loading && <p className="server-note" role="status">正在加载卡片…</p>}
      {error && <div className="output-card-toolbar"><p role="alert">{error}</p><Button className="ui-button" disabled={busy} onClick={() => {
        setDraft(null)
        showVersion(null)
        setHistory(null)
        setError('')
        setLoading(true)
        setReload(value => value + 1)
      }}>刷新卡片</Button></div>}
      {status && <p className="server-note" role="status">{status}</p>}
      {!loading && !error && !cards.length && <EmptyState title="暂无 Output 卡片"/>}
      {current && <div className="output-card-content">
        <div className="output-card-toolbar output-card-actions">
          <Button className="ui-button primary" disabled={busy || Boolean(snapshot) || !current.items.length || confirmedDraft === current.draftRevision} onClick={() => void perform(async () => {
            const confirmed = await apiClient.post<Snapshot>(`${cardPath}/versions`, { expectedDraftRevision: current.draftRevision })
            setDraft({ ...current, latestConfirmedVersion: confirmed.version })
            setConfirmedDraft(confirmed.sourceDraftRevision)
            setHistory(null)
            showVersion(confirmed)
            setStatus(`已确认版本 ${confirmed.version}`)
          })}>确认输出</Button>
          <Button className="ui-button" disabled={busy || !current.latestConfirmedVersion} aria-expanded={Boolean(history)} onClick={() => {
            if (history) setHistory(null)
            else void perform(() => loadHistory())
          }}>历史版本</Button>
          {snapshot && <Button className="ui-button" onClick={() => showVersion(null)}>返回草稿</Button>}
        </div>
        {history && <div className="output-card-toolbar" aria-label="历史版本列表">
          {history.items.map(version => <Button key={version.version} className="ui-button" disabled={busy} aria-pressed={snapshot?.version === version.version}
            onClick={() => void perform(async () => showVersion(await apiClient.get<Snapshot>(`${cardPath}/versions/${version.version}`)))}>版本 {version.version}</Button>)}
          {history.nextAfter !== null && <Button className="ui-button" disabled={busy} onClick={() => void perform(() => loadHistory(history.nextAfter!))}>更多版本</Button>}
        </div>}
        {snapshot && <div className="output-card-toolbar">
          <p className="server-note">版本 {snapshot.version}</p>
          <Button className="ui-button" disabled={busy || !exportIds.length} onClick={() => {
            const query = new URLSearchParams(exportIds.map(id => ['outputId', id]))
            deliver(`${cardPath}/versions/${snapshot.version}/zip?${query}`, 'application/zip')
          }}>下载 ZIP{exportIds.length > 0 && `（${exportIds.length}）`}</Button>
        </div>}
        {deliveryError && <p role="alert">{deliveryError}</p>}
        {!snapshot && !current.items.length && <EmptyState title="卡片暂无结果"><p>勾选下方的运行结果，再点「添加所选」。</p></EmptyState>}
        <ul className="output-card-items">
          {(snapshot?.items ?? current.items).map((item, index) => <OutputPreview
            key={`${snapshot?.version ?? 'draft'}:${item.outputId}`} item={item} index={index} version={snapshot?.version}
            path={snapshot
              ? `${cardPath}/versions/${snapshot.version}/items/${encodeURIComponent(item.outputId)}/content`
              : item.executionId===null ? `${cardPath}/draft/items/${encodeURIComponent(item.outputId)}/content`
              : `${projectPath}/workflows/executions/${encodeURIComponent(item.executionId)}/outputs/${encodeURIComponent(item.outputId)}/content` as ApiPath}
            actions={!snapshot ? <div className="output-card-toolbar">
              {([-1,1] as const).map(step=><Button key={step} className="ui-button" disabled={busy||index+step<0||index+step>=current.items.length}
                aria-label={`结果 ${index+1}${step<0?'上移':'下移'}`} onClick={()=>void perform(()=>{
                  const items=[...current.items]
                  const other=index+step
                  ;[items[index],items[other]]=[items[other],items[index]]
                  return save(items,'已更新顺序')
                })}>{step<0?'上移':'下移'}</Button>)}
            </div> : <div className="output-card-toolbar">
              <label className="output-card-export-choice">
                <input type="checkbox" checked={exportIds.includes(item.outputId)} disabled={busy} onChange={() =>
                  setExportIds(ids => ids.includes(item.outputId) ? ids.filter(id => id !== item.outputId) : [...ids, item.outputId])} />
                <span>勾选<span className="output-card-visually-hidden">结果 {index + 1} 加入 ZIP</span></span>
              </label>
              <Button className="ui-button" disabled={busy} aria-label={`下载结果 ${index + 1}`} onClick={() =>
                deliver(`${cardPath}/versions/${snapshot.version}/items/${encodeURIComponent(item.outputId)}/download`, item.mediaType ?? 'text/plain')
              }>下载</Button>
              {item.executionId!==null&&<OutputCardAssetDialog path={`${cardPath}/versions/${snapshot.version}/items/${encodeURIComponent(item.outputId)}/promote`}
                projectPath={projectPath} userId={userId} image={item.dataType === 'material.image@1'} disabled={busy}
                onSaved={version => setStatus(`已保存为资产版本 ${version}`)} />}
            </div>}
            onRemove={snapshot || busy ? undefined : () => void perform(() => save(current.items.filter(value => value.outputId !== item.outputId), '已移除引用'))} />)}
        </ul>
      </div>}
    </section>
  </>
}
