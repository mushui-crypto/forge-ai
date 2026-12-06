import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { ModalBody, ModalDialog, ModalHeader } from '@/components/ui/modal'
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
    {failed?<Button type="button" variant="outline" onClick={()=>{setBroken(undefined);preview.retry()}}>重试图片预览</Button>:
      !preview.url&&<div className="director-image-skeleton" role="status" aria-label="正在加载图片"/>}
    <ModalDialog size="xl" className="director-image-lightbox" open={open} onOpenChange={setOpen} trigger={
      !failed&&preview.url&&<button type="button" aria-label={`放大查看 ${name}`}>
        <img src={preview.url} alt={name} onError={()=>setBroken(preview.url)}/>
      </button>
    }>
      <ModalHeader title={name} closeLabel="关闭图片预览"/>
      <ModalBody><img src={original.url??preview.url} alt={name}/></ModalBody>
    </ModalDialog>
    <figcaption className="director-reply-actions"><span>{name}{version!=null?` · v${version}`:''}{candidate?' · 候选':''}</span>
      {onQuote&&<Button type="button" size="sm" variant="ghost" onClick={()=>onQuote(preview.url)}>引用此图</Button>}
      {onLocate&&<Button type="button" size="sm" variant="ghost" onClick={onLocate}>定位画布</Button>}
    </figcaption>
  </figure>
}
