export const artifactReplyLimit = 48000
export type ArtifactMetadata = {type:'design'|'production'|'technical'|'checklist';title:string;summary:string}
export const artifactLabels = {design:'设计文档',production:'生产规范',technical:'实施方案',checklist:'制作清单'} as const

export function readArtifactMetadata(value:unknown):ArtifactMetadata|undefined {
 if(!value||typeof value!=='object'||Array.isArray(value))return
 const {type,title,summary}=value as Record<string,unknown>
 if(typeof type!=='string'||!Object.hasOwn(artifactLabels,type)||typeof title!=='string'||!title.trim()||title.length>120||
   typeof summary!=='string'||!summary.trim()||summary.length>240)return
 return {type:type as ArtifactMetadata['type'],title,summary}
}

export type ArtifactMessageReference={kind:'agent-message';conversationId:string;messageId:string}
export function readArtifactMessageReference(content:unknown):ArtifactMessageReference|undefined{
 if(!content||typeof content!=='object'||!('artifactReference'in content))return
 const ref=content.artifactReference
 if(!ref||typeof ref!=='object')return
 const {kind,conversationId,messageId}=ref as Partial<ArtifactMessageReference>
 if(kind==='agent-message'&&typeof conversationId==='string'&&conversationId.length>0&&conversationId.length<=160&&
   typeof messageId==='string'&&messageId.length>0&&messageId.length<=160)return {kind,conversationId,messageId}
}
