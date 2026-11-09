// The original smoke script exercised the retired legacy Agent mock UI.
// Keep the historical npm entry point, but run the formal Agent UI and the
// already established Canvas → Agent → TaskRun browser regression instead.
await import('./e1-agent-browser.mjs')
const { spawn } = await import('node:child_process')
const result = await new Promise((resolve, reject) => {
  const child = spawn(process.execPath, ['scripts/canvas-c3-r1-browser.mjs'], { stdio: 'inherit' })
  child.once('error', reject)
  child.once('exit', code => code === 0 ? resolve(code) : reject(new Error(`Canvas Agent browser regression exited ${code}`)))
})
void result
