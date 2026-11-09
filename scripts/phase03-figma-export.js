// Developer-only exporter. Converts rendered prototype geometry to SVG primitives.
const screens = {specification:'01-asset-specification',detail:'02-asset-detail',history:'03-version-history',comparison:'04-version-comparison',lineage:'05-asset-lineage',lifecycle:'06-asset-lifecycle'}
const frame=document.querySelector('#frame'), status=document.querySelector('#status')
const escape = s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const n = x=>Number(x.toFixed(2))
const visibleColor=c=>c && c!=='transparent' && c!=='rgba(0, 0, 0, 0)'
const radius=(s,r)=>{let v=parseFloat(s.borderTopLeftRadius)||0;return s.borderTopLeftRadius.includes('%')?Math.min(r.width,r.height)*v/100:v}
const load = screen=>new Promise((resolve,reject)=>{frame.onload=resolve;frame.onerror=reject;frame.src=`/?phase03=1&export-screen=${screen}#${screen}`})
async function exportScreen(screen){
 status.textContent='正在生成…'; await load(screen)
 const doc=frame.contentDocument, win=frame.contentWindow; await doc.fonts.ready
 await Promise.all([...doc.images].map(i=>i.decode().catch(()=>{})))
 const canvas=doc.createElement('canvas'), artwork=doc.querySelector('.p3-art img');let art='';if(artwork){canvas.width=artwork.naturalWidth;canvas.height=artwork.naturalHeight;canvas.getContext('2d').drawImage(artwork,0,0);art=canvas.toDataURL('image/jpeg',.9)}
 const images={};for(const img of doc.images){const path=new URL(img.src).pathname;if(path.includes('guard.png'))images[img.src]=art;else if(!images[img.src]){const logo=doc.createElement('canvas');logo.width=img.naturalWidth;logo.height=img.naturalHeight;logo.getContext('2d').drawImage(img,0,0);images[img.src]=logo.toDataURL('image/png')}}
 let parts=[],defs=[],clipId=0
 const addClip=(r,rad=0)=>{const id=`clip${++clipId}`;defs.push(`<clipPath id="${id}"><rect x="${n(r.x)}" y="${n(r.y)}" width="${n(r.width)}" height="${n(r.height)}" rx="${n(rad)}"/></clipPath>`);return id}
 const textStyle=(style)=>`fill="${escape(style.color)}" font-family="${escape(style.fontFamily)}" font-size="${escape(style.fontSize)}" font-weight="${escape(style.fontWeight)}"${style.fontStyle==='italic'?' font-style="italic"':''}${style.letterSpacing!=='normal'?` letter-spacing="${escape(style.letterSpacing)}"`:''}`
 function drawText(value,rect,style){if(!value.trim()||!rect.width||!rect.height)return;let text=style.textTransform==='uppercase'?value.toUpperCase():value;const size=parseFloat(style.fontSize)||12;let y=rect.top+(rect.height-size)/2+size*.86;parts.push(`<text x="${n(rect.left)}" y="${n(y)}" ${textStyle(style)} xml:space="preserve">${escape(text)}</text>`)}
 function textNode(node,parent){const raw=node.nodeValue;if(!raw||!raw.trim())return;const style=win.getComputedStyle(parent), range=doc.createRange();let line='',box=null
  const flush=()=>{if(box)drawText(line,box,style);line='';box=null}
  for(let i=0;i<raw.length;i++){range.setStart(node,i);range.setEnd(node,i+1);const r=range.getBoundingClientRect();if(!r.height||!r.width){if(line&&!/\s/.test(raw[i]))line+=raw[i];continue}if(box&&Math.abs(box.top-r.top)>2)flush();if(!box)box={left:r.left,top:r.top,width:r.width,height:r.height};else box.width=r.right-box.left;line+=raw[i]}
  flush()
 }
 function cloneSvg(svg,r){const clone=svg.cloneNode(true), original=[svg,...svg.querySelectorAll('*')], copied=[clone,...clone.querySelectorAll('*')];original.forEach((el,i)=>{const c=win.getComputedStyle(el);for(const prop of ['fill','stroke','stroke-width','stroke-dasharray','stroke-linecap','stroke-linejoin','opacity']){const value=c.getPropertyValue(prop);if(value)copied[i].setAttribute(prop,value)}copied[i].removeAttribute('class');copied[i].removeAttribute('style')});clone.setAttribute('xmlns','http://www.w3.org/2000/svg');clone.setAttribute('x',n(r.x));clone.setAttribute('y',n(r.y));clone.setAttribute('width',n(r.width));clone.setAttribute('height',n(r.height));return new XMLSerializer().serializeToString(clone)}
 function walk(el){if(el.nodeType!==1)return;const style=win.getComputedStyle(el);if(style.display==='none'||style.visibility==='hidden'||Number(style.opacity)===0)return;const r=el.getBoundingClientRect();if(!r.width||!r.height||r.right<=0||r.bottom<=0||r.left>=1440||r.top>=900)return
  if(el.namespaceURI==='http://www.w3.org/2000/svg'){parts.push(cloneSvg(el,r));return}
  const tag=el.tagName.toLowerCase(), rad=radius(style,r), bg=style.backgroundColor
  if(visibleColor(bg))parts.push(`<rect x="${n(r.x)}" y="${n(r.y)}" width="${n(r.width)}" height="${n(r.height)}" rx="${n(rad)}" fill="${escape(bg)}"/>`)
  if(el.classList.contains('p3-timeline')){const dots=[...el.querySelectorAll('.p3-timeline-dot')].map(x=>x.getBoundingClientRect());if(dots.length>1)parts.push(`<line x1="${n(dots[0].x+dots[0].width/2)}" y1="${n(dots[0].y+dots[0].height/2)}" x2="${n(dots.at(-1).x+dots.at(-1).width/2)}" y2="${n(dots.at(-1).y+dots.at(-1).height/2)}" stroke="#3a4249" stroke-width="1"/>`)}
  if(el.classList.contains('p3-life-track')){const steps=[...el.querySelectorAll('.p3-life-step')];for(let i=0;i<steps.length-1;i++){const a=steps[i].firstElementChild.getBoundingClientRect(),b=steps[i+1].firstElementChild.getBoundingClientRect();parts.push(`<line x1="${n(a.right)}" y1="${n(a.y+a.height/2)}" x2="${n(b.left)}" y2="${n(b.y+b.height/2)}" stroke="${steps[i].classList.contains('done')?'#51858a':'#41494f'}" stroke-width="1"/>`)}}
  if(el.classList.contains('p3-map')){for(let y=r.top+1;y<r.bottom;y+=18)for(let x=r.left+1;x<r.right;x+=18)parts.push(`<circle cx="${n(x)}" cy="${n(y)}" r="1" fill="#56616b" fill-opacity=".33"/>`)}
  const bw=parseFloat(style.borderTopWidth);if(bw>0&&visibleColor(style.borderTopColor)&&style.borderTopStyle!=='none'){
   const all=['Right','Bottom','Left'].every(side=>style[`border${side}Width`]===style.borderTopWidth&&style[`border${side}Color`]===style.borderTopColor&&style[`border${side}Style`]===style.borderTopStyle)
   if(all)parts.push(`<rect x="${n(r.x+bw/2)}" y="${n(r.y+bw/2)}" width="${n(r.width-bw)}" height="${n(r.height-bw)}" rx="${n(rad)}" fill="none" stroke="${escape(style.borderTopColor)}" stroke-width="${n(bw)}"/>`)
  }
  for(const side of ['Top','Right','Bottom','Left']){const w=parseFloat(style[`border${side}Width`]), c=style[`border${side}Color`];if(!w||!visibleColor(c)||style[`border${side}Style`]==='none')continue;const all=['Top','Right','Bottom','Left'].every(x=>style[`border${x}Width`]===style.borderTopWidth&&style[`border${x}Color`]===style.borderTopColor&&style[`border${x}Style`]===style.borderTopStyle);if(all)continue;const coords={Top:[r.left,r.top,r.right,r.top],Bottom:[r.left,r.bottom,r.right,r.bottom],Left:[r.left,r.top,r.left,r.bottom],Right:[r.right,r.top,r.right,r.bottom]}[side];parts.push(`<line x1="${n(coords[0])}" y1="${n(coords[1])}" x2="${n(coords[2])}" y2="${n(coords[3])}" stroke="${escape(c)}" stroke-width="${n(w)}"/>`)}
  if(tag==='img'){const pr=el.parentElement.getBoundingClientRect(),ps=win.getComputedStyle(el.parentElement),id=addClip(pr,radius(ps,pr));parts.push(`<image x="${n(r.x)}" y="${n(r.y)}" width="${n(r.width)}" height="${n(r.height)}" preserveAspectRatio="xMidYMid ${style.objectFit==='contain'?'meet':'slice'}" xlink:href="${images[el.src]}" clip-path="url(#${id})"/>`);return}
  if(['input','textarea','select'].includes(tag)){const value=tag==='select'?el.selectedOptions[0]?.textContent:el.value||el.placeholder;if(value){const inset=parseFloat(style.paddingLeft)||10;const textRect={left:r.left+inset,top:r.top+(tag==='textarea'?parseFloat(style.paddingTop)||7:(r.height-(parseFloat(style.fontSize)||12)*1.3)/2),width:r.width-inset*2,height:(parseFloat(style.fontSize)||12)*1.3};const textS=tag==='textarea'&&!el.value?{...style,color:'#777b84'}:style;drawText(value,textRect,textS)}return}
  const clipping=['hidden','clip'].includes(style.overflow)||['hidden','clip'].includes(style.overflowX);if(clipping)parts.push(`<g clip-path="url(#${addClip(r,rad)})">`)
  const children=[...el.childNodes];if(el.classList.contains('p3-compare-pane'))children.sort((a,b)=>Number(a.nodeType===1&&a.classList.contains('p3-image-label'))-Number(b.nodeType===1&&b.classList.contains('p3-image-label')));for(const child of children){if(child.nodeType===3)textNode(child,el);else if(child.nodeType===1)walk(child)}
  if(clipping)parts.push('</g>')
 }
 walk(doc.querySelector('.p3-shell'))
 const output=`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1440" height="900" viewBox="0 0 1440 900"><title>${screens[screen]}</title><defs>${defs.join('')}</defs><rect width="1440" height="900" fill="#101318"/>${parts.join('')}</svg>`
 const url=URL.createObjectURL(new Blob([output],{type:'image/svg+xml'}));const a=document.createElement('a');a.href=url;a.download=`${screens[screen]}.svg`;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);status.textContent=`${screens[screen]} 已导出`
}
document.querySelectorAll('button[data-screen]').forEach(button=>button.addEventListener('click',()=>{exportScreen(button.dataset.screen).catch(error=>{console.error(error);status.textContent=`失败：${error.message}`})}))
