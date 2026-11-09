const genrePrefix='forge.ui.genre:'
const specPrefix='forge.ui.asset-spec:'
const coverPrefix='forge.ui.cover:'
const referencePrefix='forge.ui.reference:'
export type ProjectView={id:string;name:string;description:string;style:string;genre:string;cover:string|null;referenceImages:string[];assetCount:number|null;specs:Record<string,string>;revision:number;constraints:string[]}
type ProjectDetail={project:{id:string;name:string;revision:number};context:{description:string;visualStyle:string;constraints:string[]}}
const localAsset=(value:string)=>/^\/assets\/[a-zA-Z0-9_./-]+\.(?:png|jpe?g|webp|svg)$/i.test(value)&&!value.split('/').includes('..')
export function projectDetailView(value:ProjectDetail):ProjectView{
 const genre=value.context.constraints.find(x=>x.startsWith(genrePrefix))?.slice(genrePrefix.length)||'未分类',specs:Record<string,string>={}
 for(const item of value.context.constraints)if(item.startsWith(specPrefix)){const part=item.slice(specPrefix.length),at=part.indexOf('=');if(at>0)specs[part.slice(0,at)]=part.slice(at+1)}
 const coverValue=value.context.constraints.find(x=>x.startsWith(coverPrefix))?.slice(coverPrefix.length)||''
 const referenceImages=value.context.constraints.filter(x=>x.startsWith(referencePrefix)).map(x=>x.slice(referencePrefix.length)).filter(localAsset)
 return {id:value.project.id,name:value.project.name,revision:value.project.revision,description:value.context.description,style:value.context.visualStyle,genre,cover:localAsset(coverValue)?coverValue:null,referenceImages,assetCount:null,specs,constraints:[...value.context.constraints]}
}
export function projectContextConstraints(current:readonly string[],genre:string,specs:Record<string,string>):string[]{return [...current.filter(x=>!x.startsWith(genrePrefix)&&!x.startsWith(specPrefix)),`${genrePrefix}${genre.trim()||'未分类'}`,...Object.entries(specs).filter(([,v])=>v.trim()).map(([k,v])=>`${specPrefix}${k}=${v.trim()}`)]}
