import assert from 'node:assert/strict'
import {createServer} from 'vite'
import {openChrome} from './lib/workflow-fixture-chrome.mjs'
import {until} from './lib/p09-c02-03-fixture.mjs'

const path='/api/v1/projects/fixture/output-cards/card/versions/1/items/image/promote'
const posts=[]
const receipts=new Map()
let originalResponse
let quarantine=false
const server=await createServer({
  server:{host:'127.0.0.1',port:0},
  plugins:[{
    name:'p002c-image-dialog-fixture',
    configureServer(vite){
      vite.middlewares.use(async(req,res,next)=>{
        if(req.url==='/__p002c'){
          const html=await vite.transformIndexHtml('/__p002c',`<!doctype html><html lang="zh-CN">
            <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
            <div id="root"></div><script type="module">
            import React from 'react';
            import {createRoot} from 'react-dom/client';
            import '/src/index.css';
            import '/src/design-system/tokens.css';
            import '/src/components/ui/button.css';
            import '/src/server-mode/server-mode.css';
            import '/src/server-mode/workflow-output-cards.css';
            import {OutputCardAssetDialog} from '/src/server-mode/OutputCardAssetDialog.tsx';
            document.cookie='forge_csrf=fixture; path=/';
            createRoot(document.getElementById('root')).render(React.createElement(OutputCardAssetDialog,
              {projectPath:'/api/v1/projects/fixture',path:${JSON.stringify(path)},userId:'fixture-user',image:true,
               disabled:false,onSaved:version=>document.body.dataset.version=version}));
            </script></html>`)
          res.setHeader('content-type','text/html; charset=utf-8')
          res.end(html)
          return
        }
        if(req.method!=='POST'||req.url!==path)return next()
        let body=''
        for await(const chunk of req)body+=chunk
        const key=req.headers['idempotency-key']
        posts.push({key,body:JSON.parse(body)})
        if(posts.length===1){originalResponse=res;return}
        const reply=quarantine
          ? {data:null,error:{code:'MEDIA_WORKER_QUARANTINED',message:'internal isolation state',retryable:true}}
          : {data:receipts.get(key)??null,error:null}
        res.writeHead(quarantine?503:201,{'content-type':'application/json'})
        res.end(JSON.stringify({...reply,meta:{requestId:'synthetic'}}))
      })
    }
  }]
})
let browser
try{
  await server.listen()
  browser=await openChrome()
  const port=server.httpServer.address().port
  const {call,wait,activate,type,evaluate}=browser
  await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false})
  await call('Page.navigate',{url:`http://127.0.0.1:${port}/__p002c`})
  await activate('保存为资产')
  await type('form input','合成图片')
  await activate('保存')
  await until(()=>originalResponse,'first POST in progress')
  await wait("document.querySelector('[role=dialog]')?.innerText.includes('暂不支持取消')",'running status')
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
  assert.ok(await evaluate("!!document.querySelector('[role=dialog]')"))
  const beforeReload=await evaluate('performance.timeOrigin')
  await call('Page.reload',{ignoreCache:true})
  await wait(`performance.timeOrigin!==${beforeReload} && document.readyState==='complete'`,'new document after reload')
  receipts.set(posts[0].key,{assetId:'synthetic-asset',versionId:'synthetic-version',versionNumber:1})
  originalResponse.destroy()
  await activate('保存为资产')
  await wait("document.querySelector('[role=dialog]')?.innerText.includes('使用原请求')",'saved intent after reload')
  await activate('继续保存')
  await wait("document.body.dataset.version==='1'",'replayed receipt')
  assert.equal(posts.length,2)
  assert.deepEqual(posts[1],posts[0])
  assert.equal(receipts.size,1)
  quarantine=true
  await activate('保存为资产')
  await type('form input','另一张合成图片')
  await activate('保存')
  await wait("document.querySelector('[role=alert]')?.innerText.includes('图片处理服务暂时不可用')",'safe error wording')
  assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth'))
  assert.deepEqual(browser.errors,[])
  console.log(JSON.stringify({event:'browser.passed',width:390,keyboard:true,escapeDuringWrite:'dialog stays open',
    reloadReusedKey:true,uniqueReceipt:receipts.size,quarantineCopy:true}))
}finally{
  originalResponse?.destroy()
  await browser?.close()
  await server.close()
}
