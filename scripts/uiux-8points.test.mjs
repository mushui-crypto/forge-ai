import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { createServer } from 'vite'
import { extractProjectContextSummary } from '../src/agent/project-context-proposal.ts'

test('extractProjectContextSummary extracts description, visualStyle, and constraints from Director plan', () => {
  const sample = [
    '# 《钟楼余烬》基础设定',
    '',
    '## 核心玩法',
    '玩家扮演巡夜人，在封闭旧城中探索街区、解开钟楼机关并收集线索。',
    '',
    '## 视觉风格',
    '暗黑奇幻手绘厚涂，低饱和冷灰基调搭配暖琥珀光源。',
    '',
    '## 创作约束',
    '- 分辨率固定 1920x1080，保持 60fps',
    '- 不使用现代热兵器元素',
    '- 单周目流程控制在 20 分钟内',
  ].join('\n')

  const summary = extractProjectContextSummary(sample)
  assert.match(summary.description, /巡夜人/)
  assert.match(summary.visualStyle, /暗黑奇幻手绘厚涂/)
  assert.deepEqual(summary.constraints, [
    '分辨率固定 1920x1080，保持 60fps',
    '不使用现代热兵器元素',
    '单周目流程控制在 20 分钟内',
  ])
})

test('UI components render expected labels, templates, excerpts, and sending states', async () => {
  const vite = await createServer({
    appType: 'custom',
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [], entries: [] },
  })
  try {
    const { CreationHome } = await vite.ssrLoadModule('/src/server-mode/CreationHome.tsx')
    const homeSendingHtml = renderToString(createElement(CreationHome, {
      projects: [{ id: 'p1', name: '测试项目', role: 'owner', updatedAt: '2026-12-03T00:00:00Z', revision: 1 }],
      entries: [],
      projectId: 'p1',
      assets: [],
      prompt: '制作一个地牢原型',
      onPrompt: () => {},
      onSelect: () => {},
      onCreate: () => {},
      onEntry: () => {},
      onAsset: () => {},
      onSend: () => {},
      onTools: () => {},
      sending: true,
      sendDisabled: false,
      retrying: true,
      draftBusy: false,
    }))
    assert.match(homeSendingHtml, /aria-label="发送中…"/)
    assert.doesNotMatch(homeSendingHtml, /aria-label="重试发送"/)
    assert.match(homeSendingHtml, /placeholder="描述你想做的游戏世界/)
    assert.match(homeSendingHtml, /2D 横版动作闯关/)
    assert.match(homeSendingHtml, /俯视角像素收集/)
    assert.match(homeSendingHtml, /轻量叙事解谜/)

    const { AgentComposer } = await vite.ssrLoadModule('/src/components/canvas/AgentComposer.tsx')
    const composerHtml = renderToString(createElement(AgentComposer, {
      label: '继续对话',
      value: '重绘角色',
      onChange: () => {},
      onSend: () => true,
      disabled: false,
      generating: true,
      sendLabel: '重试发送',
      referencedObject: { id: 'obj-1', name: '主角立绘', kind: 'image', source: 'canvas' },
    }))
    assert.match(composerHtml, /aria-label="发送中…"/)
    assert.doesNotMatch(composerHtml, /aria-label="重试发送"/)
    assert.match(composerHtml, /已关联选中图层 · 以图生图/)

    const { CanvasArtifactPreview } = await vite.ssrLoadModule('/src/components/artifact/CanvasArtifactPreview.tsx')
    const previewHtml = renderToString(createElement(CanvasArtifactPreview, {
      projectId: 'p1',
      canvasId: 'c1',
      objectId: 'o1',
      title: '世界观设定',
      text: '这是一段足够长的游戏世界观设定正文，用于在画布文本卡片上直接展示摘要内容。',
    }))
    assert.match(previewHtml, /canvas-artifact-excerpt/)
    assert.match(previewHtml, /游戏世界观设定正文/)

    const { ExportWorkspace } = await vite.ssrLoadModule('/src/export/ExportWorkspace.tsx')
    const exportHtml = renderToString(createElement(ExportWorkspace, {
      backend: {
        load: async () => ({ assets: [], records: [] }),
        create: async () => { throw new Error('unused') },
        generate: async () => {},
        download: async () => ({ bytes: new Blob(), fileName: 'out.zip' }),
      },
    }))
    assert.match(exportHtml, /正在读取导出数据|创建并生成导出/)
  } finally {
    await vite.close()
  }
})

test('source files preserve autofill fix, single-step export generation, save-state sync, and custom asset upload', async () => {
  const [serverCss, exportTsx, directorTsx, workspaceTsx] = await Promise.all([
    readFile('src/server-mode/server-mode.css', 'utf8'),
    readFile('src/export/ExportWorkspace.tsx', 'utf8'),
    readFile('src/server-mode/Director.tsx', 'utf8'),
    readFile('src/server-mode/ServerModeWorkspace.tsx', 'utf8'),
  ])

  assert.match(serverCss, /\.server-form input:-webkit-autofill/)
  assert.match(exportTsx, /await backend\.generate\(record\.id\)/)
  assert.match(exportTsx, /下载多个文件/)
  assert.match(exportTsx, /创建并生成导出/)
  assert.match(directorTsx, /已添加到画布并保存。/)
  assert.match(directorTsx, /busy\?'发送中…'/)
  assert.match(directorTsx, /同步到项目信息/)
  assert.match(workspaceTsx, /ref=\{materialFileInput\}\s+type="file"\s+hidden/)
  assert.match(workspaceTsx, /openAsset\(firstVisibleAssetId\)/)
})
