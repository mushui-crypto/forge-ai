import { imageCardPromotionStorageKey, readImageCardPromotionIntent, retainImageCardPromotionIntent, type ImageCardPromotionIntent } from './image-card-promotion-intent'
import { imagePromotionFailure, imagePromotionRunning } from './image-promotion-feedback'
import { useEffect, useId, useState } from 'react'
import { PackagePlus } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { apiClient, ApiClientError } from '@/api/client'
import { invalidateCanvasResourceCache } from '@/app/service-access/canvas-resources'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import type { PromotedAsset } from './promotion-intent'

type ApiPath = `/api/v1/${string}`
type Asset = { id: string; name: string; type: string; revision: number }
type AssetPage={items:Asset[];nextCursor:string|null}
type Promotion = { assetId: string; versionId: string; versionNumber: number }

export function OutputCardAssetDialog({ path, projectPath, userId, image, disabled, onSaved, outputId, onDialogOpenChange, iconOnly = false }: {
  path: ApiPath; projectPath: string; userId: string; image: boolean; disabled: boolean; onSaved: (version: number, target?: PromotedAsset) => void; outputId?: string
  onDialogOpenChange?: (open: boolean) => void; iconOnly?: boolean
}) {
  // Direct Output promotion creates an asset. Only a confirmed Output Card can target an existing asset.
  const canAppendVersion = outputId === undefined
  const dialogTitle = canAppendVersion ? '保存为资产' : '保存为新资产'
  const formId = useId()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [destination, setDestination] = useState('new')
  const [assetId, setAssetId] = useState('')
  const [assets, setAssets] = useState<Asset[] | null>(null)
  const [assetNextCursor,setAssetNextCursor]=useState<string|null>(null)
  const [loadingMoreAssets,setLoadingMoreAssets]=useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [pendingIntent, setPendingIntent] = useState<ImageCardPromotionIntent | null>(null)
  const [intentUnavailable, setIntentUnavailable] = useState(false)
  const intentScope = imageCardPromotionStorageKey(userId, path)
  useEffect(() => {
    if (!canAppendVersion || !open || destination !== 'existing') return
    const controller = new AbortController()
    setAssets(null);setAssetNextCursor(null)
    void apiClient.get<AssetPage>(`${projectPath}/assets?limit=50` as ApiPath, controller.signal).then(result => {
      if (!controller.signal.aborted) {setAssets(result.items.filter(asset => asset.type === (image ? 'image' : 'text')));setAssetNextCursor(result.nextCursor)}
    }).catch(() => {
      if (!controller.signal.aborted) setError('无法读取资产。')
    })
    return () => controller.abort()
  }, [canAppendVersion, open, destination, projectPath, image, retry])

  const loadMoreAssets=async()=>{
    if(!assetNextCursor||loadingMoreAssets)return
    const controller=new AbortController()
    setLoadingMoreAssets(true)
    try{
      const result=await apiClient.get<AssetPage>(`${projectPath}/assets?limit=50&cursor=${encodeURIComponent(assetNextCursor)}` as ApiPath,controller.signal)
      setAssets(current=>[...(current??[]),...result.items.filter(asset=>asset.type===(image?'image':'text'))])
      setAssetNextCursor(result.nextCursor)
    }catch{setError('无法继续读取资产。')}
    finally{setLoadingMoreAssets(false)}
  }

  const target = assets?.find(asset => asset.id === assetId)
  return <Dialog.Root open={open} onOpenChange={value => {
    if (busy) return
    setOpen(value)
    onDialogOpenChange?.(value)
    if (value && image) {
      try {
        setPendingIntent(readImageCardPromotionIntent(sessionStorage, intentScope))
        setIntentUnavailable(false)
      } catch {
        setIntentUnavailable(true)
        setError('无法读取此前的保存请求。请先检查资产。')
      }
    }
    if (!value) {
      setName('')
      setDestination('new')
      setAssetId('')
      setAssets(null)
      setError('')
    }
  }}>
    <Dialog.Trigger asChild>{iconOnly
      ? <Button type="button" variant="outline" size="icon-sm" disabled={disabled} aria-label={dialogTitle} title={dialogTitle}
        data-canvas-asset-action><PackagePlus aria-hidden="true"/></Button>
      : <Button className="ui-button" disabled={disabled}>{dialogTitle}</Button>}</Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="server-project-overlay" />
      <Dialog.Content className="server-card server-project-dialog output-card-dialog output-card-scroll-dialog output-card-promotion-dialog" aria-describedby={undefined}>
        <header className="output-card-dialog-header">
          <Dialog.Title>{dialogTitle}</Dialog.Title>
          <Dialog.Close asChild><Button className="ui-button" disabled={busy}>关闭</Button></Dialog.Close>
        </header>
        <form id={formId} className="output-card-asset-form output-card-dialog-body" onSubmit={async event => {
          event.preventDefault()
          if (busy || intentUnavailable || (!pendingIntent && (destination === 'new' ? !name.trim() : !target))) return
          setBusy(true)
          setError('')
          try {
            const body = pendingIntent?.body ?? (destination === 'new'
              ? { name: name.trim() }
              : { assetId: target!.id, expectedRevision: target!.revision })
            const intent = image ? retainImageCardPromotionIntent(sessionStorage, intentScope, body) : null
            if (intent) setPendingIntent(intent)
            const request = intent?.body ?? body
            const result = await apiClient.post<Promotion & {asset?: {id: string}; version?: {id?: string; versionNumber: number}}>(
              path, outputId ? {...request, outputId} : request, intent?.key, { timeoutMs: 90000 },
            )
            if (image) {
              sessionStorage.removeItem(intentScope)
              setPendingIntent(null)
            }
            setOpen(false)
            onDialogOpenChange?.(false)
            setName('')
            setAssetId('')
            setAssets(null)
            setDestination('new')
            const assetId = result.asset?.id ?? result.assetId
            const versionId = result.version?.id ?? result.versionId
            const projectId=projectPath.match(/^\/api\/v1\/projects\/([^/]+)/)?.[1]
            if(projectId)invalidateCanvasResourceCache(decodeURIComponent(projectId))
            onSaved(result.version?.versionNumber ?? result.versionNumber, assetId && versionId ? {assetId, versionId} : undefined)
          } catch (cause) {
            setError(cause instanceof ApiClientError && cause.code === 'ASSET_REVISION_CONFLICT'
              ? '目标资产已更新，请刷新资产列表后重新选择。'
              : image && cause instanceof ApiClientError
                ? imagePromotionFailure(cause.code) ?? '保存结果未确认，请检查资产后再重试。'
                : image ? '保存结果未确认，请检查资产后再重试。' : '保存失败，请重试。')
            if (cause instanceof ApiClientError && cause.code === 'ASSET_REVISION_CONFLICT') {
              setAssetId('')
              if (image) {
                try {
                  sessionStorage.removeItem(intentScope)
                  setPendingIntent(null)
                } catch { setIntentUnavailable(true) }
              }
            }
          } finally { setBusy(false) }
        }}>
          {pendingIntent ? !busy && <p role="status">此前的保存结果待确认。继续保存将使用原请求。</p> : <>
          {canAppendVersion && <label>保存到
            <Select label="保存到" value={destination} disabled={busy}
              options={[{ value: 'new', label: '新建资产' }, { value: 'existing', label: '已有资产的新版本' }]}
              onValueChange={value => {
                setDestination(value)
                setError('')
                setAssets(null)
                setAssetId('')
              }} />
          </label>}
          {destination === 'new' ? <label>资产名称<input value={name} maxLength={160} disabled={busy} onChange={event => setName(event.target.value)} /></label>
            : <fieldset className="output-card-asset-options" disabled={busy}>
              <legend>目标资产</legend>
              {!assets?.length && !error && <p role="status">{assets ? '暂无同类型资产' : '正在读取资产…'}</p>}
              {assets?.map(asset => <label className="output-card-asset-option" key={asset.id}>
                <input type="radio" name="target-asset" value={asset.id} checked={assetId === asset.id}
                  onChange={() => setAssetId(asset.id)} />
                <span>{asset.name}</span>
              </label>)}
              {assetNextCursor&&<Button type="button" variant="outline" className="ui-button" disabled={loadingMoreAssets} onClick={()=>void loadMoreAssets()}>{loadingMoreAssets?'正在加载…':'加载更多资产'}</Button>}
            </fieldset>}
          </>}
        </form>
        <footer className="output-card-dialog-footer">
          {image && busy && <p role="status">{imagePromotionRunning}</p>}
          {error && <p role="alert">{error}</p>}
          {error && !pendingIntent && destination === 'existing' && <Button type="button" className="ui-button" disabled={busy} onClick={() => {
            setError('')
            setAssetId('')
            setAssets(null)
            setRetry(value => value + 1)
          }}>刷新资产列表</Button>}
          <Button type="submit" form={formId} className="ui-button primary" disabled={busy || intentUnavailable || (!pendingIntent && (destination === 'new' ? !name.trim() : !target))}>
            {busy ? '正在保存…' : pendingIntent ? '继续保存' : '保存'}
          </Button>
        </footer>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}
