// Export the six isolated prototype states as self-contained SVG/HTML snapshots.
// Requires `npm run build`; PNG asset is JPEG-compressed to avoid enormous files.
import { createServer } from 'vite'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = process.cwd()
const out = join(root, 'docs/prototypes/phase-03/svg')
const cssName = (await readdir(join(root, 'dist/assets'))).find(name => name.endsWith('.css'))
if (!cssName) throw new Error('Run npm run build before exporting.')
let css = await readFile(join(root, 'dist/assets', cssName), 'utf8')
css = css.replace(/^@import\s*"[^"]+";/, '')
const fonts = {400:'RrQPboN_4yJ0JmiMUW7sIGjd1IA9G81JfniM.ttf',500:'RrQPboN_4yJ0JmiMUW7sIGjd1IA9G817fniM.ttf',600:'RrQPboN_4yJ0JmiMUW7sIGjd1IA9G82XeXiM.ttf',700:'RrQPboN_4yJ0JmiMUW7sIGjd1IA9G82ueXiM.ttf'}
const fontCss = (await Promise.all(Object.entries(fonts).map(async ([weight, file]) => {
 const response = await fetch(`https://fonts.gstatic.com/s/oxanium/v21/${file}`)
 if (!response.ok) throw new Error(`Could not fetch Oxanium ${weight}: ${response.status}`)
 const encoded = Buffer.from(await response.arrayBuffer()).toString('base64')
 return `@font-face{font-family:Oxanium;font-style:normal;font-weight:${weight};src:url(data:font/ttf;base64,${encoded}) format('truetype')}`
}))).join('\n')
const jpeg = join(tmpdir(), 'forge-phase03-art.jpg')
execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '88', join(root, 'public/assets/concept/guard.png'), '--out', jpeg], {stdio:'ignore'})
const data = async (path, mime) => `data:${mime};base64,${(await readFile(path)).toString('base64')}`
const assets = {
 '/assets/concept/guard.png': await data(jpeg, 'image/jpeg'),
 '/assets/forge-mark.svg': await data(join(root, 'public/assets/forge-mark.svg'), 'image/svg+xml'),
 '/assets/forge-wordmark.svg': await data(join(root, 'public/assets/forge-wordmark.svg'), 'image/svg+xml'),
}
const server = await createServer({server:{middlewareMode:true}, appType:'custom', logLevel:'error'})
try {
 const {default: Phase03} = await server.ssrLoadModule('/src/phase03/Phase03.tsx')
 const screens = [['specification','01-asset-specification'],['detail','02-asset-detail'],['history','03-version-history'],['comparison','04-version-comparison'],['lineage','05-asset-lineage'],['lifecycle','06-asset-lifecycle']]
 for (const [screen, name] of screens) {
  globalThis.location = {hash:`#${screen}`}
  let markup = renderToStaticMarkup(React.createElement(Phase03))
  markup = markup.replace(/<link rel="preload"[^>]*\/>/g, '')
  markup = markup.replace(/<svg\b(?![^>]*\sxmlns=)/g, '<svg xmlns="http://www.w3.org/2000/svg"')
  for (const [url, embedded] of Object.entries(assets)) markup = markup.replaceAll(url, embedded)
  const style = `${fontCss}\n${css}\nhtml,body{width:1440px;height:900px;margin:0}.svg-root{width:1440px;height:900px;overflow:hidden}.p3-shell{min-height:900px}.sidebar{height:900px}.main-area{min-height:900px}`
  const svg = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="900" viewBox="0 0 1440 900"><title>FORGE AI Phase 03 · ${name}</title><style type="text/css"><![CDATA[${style}]]></style><foreignObject x="0" y="0" width="1440" height="900"><div xmlns="http://www.w3.org/1999/xhtml" class="svg-root">${markup}</div></foreignObject></svg>`
  await writeFile(join(out, `${name}.svg`), svg)
  console.log(`${name}.svg`)
 }
} finally {await server.close()}
