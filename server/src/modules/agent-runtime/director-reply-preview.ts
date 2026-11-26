/** Read only the first public field of the expected response. Unknown order falls back to the validated reply. */
export function directorReplyPreview(json: string, planned: boolean): string {
  const prefix = planned
    ? /^\s*\{\s*"answerMode"\s*:\s*"(?:reply|clarify)"\s*,\s*"answerText"\s*:\s*"/
    : /^\s*\{\s*"message"\s*:\s*"/
  const match = prefix.exec(json)
  if (!match) return ''
  const body = json.slice(match[0].length)
  // eslint-disable-next-line no-control-regex -- JSON strings cannot contain literal U+0000 through U+001F.
  const encoded = /^(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*/.exec(body)?.[0] ?? ''
  const decoded: string = JSON.parse('"' + encoded + '"')
  return decoded.replaceAll(String.fromCharCode(0), '').slice(0, 48000).replace(/[\uD800-\uDBFF]$/, '')
}

// Overlap at the seam is common when the model repeats its last Markdown line.
// Keep whitespace and short repetitions, which can carry Markdown syntax.
export function appendDirectorSuffix(prefix:string, fragment:string,streaming=false){
  if(!fragment)return prefix
  if(fragment.startsWith(prefix))return fragment
  // Some models restart from an earlier heading despite receiving the outline.
  // Drop only a leading replay of known sections, up to the first new section.
  const heading=/^(#{1,6})[ \t]+(.+?)\s*$/gm
  const first=/^\s*(#{1,6})[ \t]+([^\n]+)/.exec(fragment)
  if(streaming&&/^\s*#{1,6}(?:[ \t]+[^\n]*)?$/.test(fragment))return prefix
  if(first){
    const sections=Array.from(prefix.matchAll(heading),match=>match[1]+' '+match[2]!.trim())
    const completed=new Set(sections.slice(0,-1))
    if(completed.has(first[1]+' '+first[2]!.trim())){
      const next=Array.from(fragment.matchAll(heading)).find(match=>
        !completed.has(match[1]+' '+match[2]!.trim())&&(!streaming||fragment.indexOf('\n',match.index)>=0))
      if(!next)return prefix
      fragment='\n\n'+fragment.slice(next.index)
    }
  }
  const boundary=prefix.slice(-10000)
  // Only candidate positions matching the first eight characters can overlap.
  if(streaming&&boundary.includes(fragment))return prefix
  const anchor=fragment.slice(0,8)
  let offset=anchor.length===8?boundary.indexOf(anchor):-1
  while(offset>=0){
    const overlap=boundary.slice(offset)
    if(fragment.startsWith(overlap))return prefix+fragment.slice(overlap.length)
    // A streaming fragment may end inside a repeated line.
    if(streaming&&overlap.startsWith(fragment))return prefix
    offset=boundary.indexOf(anchor,offset+1)
  }
  return prefix+fragment
}
