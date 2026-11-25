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
  return decoded.replaceAll(String.fromCharCode(0), '').slice(0, 12000).replace(/[\uD800-\uDBFF]$/, '')
}
