import assert from 'node:assert/strict'
import {openChrome} from '../lib/workflow-fixture-chrome.mjs'
import {installDirectorFixture} from '../lib/director-browser-fixture.mjs'

const [origin,mode,folder]=process.argv.slice(2)
assert.ok(['cancelled','game-plan','clarification','artifact'].includes(mode))
const browser=await openChrome()
try{
  await browser.call('Network.setBlockedURLs',{urls:['*://*/api/*']})
  await installDirectorFixture(browser,null,mode)
  const url=new URL('?view=canvas&project=project&canvas=canvas',origin)
  await browser.call('Page.navigate',{url:url.href})
  const run='.server-director-thread.is-compact [data-run-id="run"]'
  const text='document.querySelector('+JSON.stringify(run)+')?.textContent'
  if(mode==='artifact'){
    await browser.clickSelector('.artifact-card-main')
    await browser.wait("document.querySelector('.artifact-reader .director-reply')?.textContent.endsWith('保留结尾。')",'full artifact')
  }else{
    const expected={cancelled:'继续生成','game-plan':'转换为制作画布',clarification:'请补充上一条策划正文'}
    await browser.wait(text+'?.includes('+JSON.stringify(expected[mode])+')','expected reply action')
    const body=await browser.evaluate(text)
    assert.equal(body.includes('转换为制作画布'),mode==='game-plan')
    if(mode==='cancelled'){
      for(const word of ['重新执行','回复未完成','复制正文'])assert.ok(body.includes(word),word)
      await browser.clickSelector(run+' .director-recovery summary')
    }
  }
  await browser.capture(mode,folder,mode==='artifact'?'.artifact-reader':run)
  assert.equal(await browser.evaluate('directorFixture.submissions.length'),0)
  console.log(JSON.stringify({mode,result:'passed'}))
}finally{await browser.close()}
