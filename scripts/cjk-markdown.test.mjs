import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { remarkCjkBold } from '../src/components/artifact/cjk-markdown.ts'

function renderMarkdown(markdown) {
  return renderToStaticMarkup(
    React.createElement(
      ReactMarkdown,
      { skipHtml: true, disallowedElements: ['img'], remarkPlugins: [remarkGfm, remarkCjkBold] },
      markdown,
    ),
  )
}

test('CJK bold spans parse adjacent to Chinese characters and full-width punctuation', () => {
  assert.equal(
    renderMarkdown('**推荐 A，待确认。**更适配横版探索与双单位战斗'),
    '<p><strong>推荐 A，待确认。</strong>更适配横版探索与双单位战斗</p>',
  )
  assert.equal(
    renderMarkdown('**P0 决策格式：**可回复“1A、2A、3A、4A、5A、6A”'),
    '<p><strong>P0 决策格式：</strong>可回复“1A、2A、3A、4A、5A、6A”</p>',
  )
  assert.equal(
    renderMarkdown('**即时战斗成立：**移动、攻击、受击与掉落反馈清晰'),
    '<p><strong>即时战斗成立：</strong>移动、攻击、受击与掉落反馈清晰</p>',
  )
  assert.equal(
    renderMarkdown('前置中文**粗体内容（含括号）**后置中文'),
    '<p>前置中文<strong>粗体内容（含括号）</strong>后置中文</p>',
  )
  assert.equal(
    renderMarkdown('正常中文**（括号内粗体）**后面跟着中文'),
    '<p>正常中文<strong>（括号内粗体）</strong>后面跟着中文</p>',
  )
  assert.equal(
    renderMarkdown('测试「**引号内粗体**」与**“全角引号粗体”**后续'),
    '<p>测试「<strong>引号内粗体</strong>」与<strong>“全角引号粗体”</strong>后续</p>',
  )
  assert.equal(
    renderMarkdown('**A（B）**C 与 **Note:**中文说明'),
    '<p><strong>A（B）</strong>C 与 <strong>Note:</strong>中文说明</p>',
  )
  assert.equal(
    renderMarkdown('***粗斜体。***后续'),
    '<p><em><strong>粗斜体。</strong></em>后续</p>',
  )
})

test('CJK bold works inside lists, GFM tables, links, and around inline code', () => {
  assert.equal(
    renderMarkdown('1. **核心玩法：**横版探索'),
    '<ol>\n<li><strong>核心玩法：</strong>横版探索</li>\n</ol>',
  )
  assert.equal(
    renderMarkdown('| 列1 | 列2 |\n| --- | --- |\n| **P0 决策格式：**可回复 | **推荐 A，待确认。**更适配 |'),
    '<table><thead><tr><th>列1</th><th>列2</th></tr></thead><tbody><tr><td><strong>P0 决策格式：</strong>可回复</td><td><strong>推荐 A，待确认。</strong>更适配</td></tr></tbody></table>',
  )
  assert.equal(
    renderMarkdown('**[文档链接](https://example.com)（必读）**后续中文'),
    '<p><strong><a href="https://example.com">文档链接</a>（必读）</strong>后续中文</p>',
  )
  assert.equal(
    renderMarkdown('**P0 `code` 格式：**可回复'),
    '<p><strong>P0 <code>code</code> 格式：</strong>可回复</p>',
  )
})

test('inline code spans, fenced code blocks, escaped asterisks, single-asterisk footnotes, and ASCII rules remain intact', () => {
  assert.equal(
    renderMarkdown('测试`代码内**不解析**`以及\\*\\*转义不解析\\*\\*'),
    '<p>测试<code>代码内**不解析**</code>以及**转义不解析**</p>',
  )
  assert.equal(
    renderMarkdown('```\n**推荐 A，待确认。**更适配\n```'),
    '<pre><code>**推荐 A，待确认。**更适配\n</code></pre>',
  )
  assert.equal(
    renderMarkdown('**未闭合的流式输出：'),
    '<p>**未闭合的流式输出：</p>',
  )
  assert.equal(
    renderMarkdown('中文（注*）与（注*）说明'),
    '<p>中文（注*）与（注*）说明</p>',
  )
  assert.equal(
    renderMarkdown('foo**"bar"**baz and foo_bar_baz'),
    '<p>foo**&quot;bar&quot;**baz and foo_bar_baz</p>',
  )
})
