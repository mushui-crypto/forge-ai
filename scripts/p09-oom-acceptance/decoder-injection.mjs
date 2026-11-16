// Loaded only by the isolated test peer. The application decoder on disk is unchanged.
import {registerHooks} from 'node:module'
import {writeSync} from 'node:fs'

const mode = process.env.FORGE_TEST_OOM_STAGE
function inject() {
  writeSync(2, 'inject:' + mode + '\n')
  Buffer.alloc(280 * 1024 * 1024, 0x5a)
  writeSync(2, 'allocation unexpectedly completed\n')
}
if (mode === 'before') inject()
if (mode === 'during') {
  const decoder = new URL('../../server/src/modules/workflow-runtime/image-decode.mjs', import.meta.url).href
  const hook = 'for await(const chunk of pixels){'
  globalThis.forgeTestDecoderOom = inject
  registerHooks({
    load(url, context, next) {
      const result = next(url, context)
      if (url !== decoder) return result
      const source = result.source.toString()
      if (source.split(hook).length !== 2) throw Error('Decoder raw stream seam changed')
      // The verifier has received its first raw chunk and has yet to check its pixel budget.
      return {...result, source:source.replace(hook, hook+'globalThis.forgeTestDecoderOom();')}
    }
  })
}
