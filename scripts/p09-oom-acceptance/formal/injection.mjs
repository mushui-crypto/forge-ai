// Installed only by the isolated runner as a systemd drop-in. Root controls
// the single mode file. Nothing in the API/socket request selects a fault.
import {readFileSync} from 'node:fs'
import {registerHooks} from 'node:module'
import {setTimeout as delay} from 'node:timers/promises'

const target = new URL('./image-decode.mjs',import.meta.url)
if (process.argv[1] === target.pathname) {
  const mode = readFileSync(new URL('./test-mode',import.meta.url),'utf8').trim()
  const allocate = () => {
    Buffer.alloc(280 * 1024 * 1024,0x5a)
    throw Error('OOM load unexpectedly survived')
  }
  if (mode === 'before') allocate()
  else if (mode === 'during') {
    const seam = 'for await(const chunk of pixels){'
    globalThis.testAllocate = allocate
    registerHooks({
      load(url, context, next) {
        const result = next(url,context)
        if (url !== target.href) return result
        const source = result.source.toString()
        if (source.split(seam).length !== 2) throw Error('Decoder seam changed')
        return {...result,source:source.replace(seam,seam+'globalThis.testAllocate();')}
      }
    })
  } else if (mode === 'hold') await delay(60000)
  else if (mode !== 'normal') throw Error('Unknown acceptance mode')
}
