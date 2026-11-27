import { useState } from 'react'
import { Dialog } from 'radix-ui'
import { Button } from '@/components/ui/button'
import { useMaterialResource } from '@/app/service-access/material-preview'

export function DirectorDeliveryImage({projectId,materialId,name,version,candidate,onQuote,onLocate}:{
  projectId:string;materialId:string;name:string;version?:number|null;candidate?:boolean;onQuote?:(previewUrl?:string)=>void;onLocate?:()=>void
}){
  const [open,setOpen]=useState(false)
  const preview=useMaterialResource(projectId,materialId,'preview',true)
  const original=useMaterialResource(projectId,materialId,'original',open)
  const [broken,setBroken]=useState<string>()
  const failed=Boolean(preview.error||preview.status&& !['ready','pending'].includes(preview.status)||broken&&broken===preview.url)
  return <figure className="director-delivery-image" aria-label="图片产物">
    <Dialog.Root open={open} onOpenChange={setOpen}>
      {failed?<Button type="button" variant="outline" onClick={()=>{setBroken(undefined);preview.retry()}}>重试图片预览</Button>:
        preview.url?<Dialog.Trigger asChild><button type="button" aria-label={`放大查看 ${name}`}><img src={preview.url} alt={name} onError={()=>setBroken(preview.url)}/></button></Dialog.Trigger>:
        <div className="director-image-skeleton" role="status" aria-label="正在加载图片"/>}
      <Dialog.Portal><Dialog.Overlay className="director-image-overlay"/><Dialog.Content className="director-image-lightbox" aria-describedby={undefined}>
        <header><Dialog.Title>{name}</Dialog.Title><Dialog.Close asChild><Button variant="outline" size="sm">关闭</Button></Dialog.Close></header>
        <img src={original.url??preview.url} alt={name}/>
      </Dialog.Content></Dialog.Portal>
    </Dialog.Root>
    <figcaption className="director-reply-actions"><span>{name}{version!=null?` · v${version}`:''}{candidate?' · 候选':''}</span>
      {onQuote&&<Button type="button" size="sm" variant="ghost" onClick={()=>onQuote(preview.url)}>引用此图</Button>}
      {onLocate&&<Button type="button" size="sm" variant="ghost" onClick={onLocate}>定位画布</Button>}
    </figcaption>
  </figure>
}
