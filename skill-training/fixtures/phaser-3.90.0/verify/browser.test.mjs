import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { openChrome } from '../../../../scripts/lib/workflow-fixture-chrome.mjs';

const project = resolve(process.env.GE01_PROJECT_DIR ?? fileURLToPath(new URL('../seed/', import.meta.url)));
const dist = resolve(project, 'dist');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
let server, browser, page, visit = 0;

before(async () => {
  const files = new Map();
  files.set('/', [types['.html'], await readFile(resolve(dist, 'index.html'))]);
  for (const name of await readdir(resolve(dist, 'assets'))) {
    const type = types[extname(name)];
    if (type) files.set(`/assets/${name}`, [type, await readFile(resolve(dist, 'assets', name))]);
  }
  server = createServer((request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    const file = files.get(path);
    if (!file) {
      response.writeHead(404).end();
      return;
    }
    const [contentType, body] = file;
    response.writeHead(200, { 'Content-Type': contentType }).end(body);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  page = `http://127.0.0.1:${server.address().port}/`;
  browser = await openChrome();
});

after(async () => {
  try {
    await browser?.close();
  } finally {
    if (server?.listening) await new Promise((done) => server.close(done));
  }
});

beforeEach(async () => {
  const url = `${page}?visit=${++visit}`;
  await browser.call('Page.navigate', { url });
  await browser.wait(`location.href === ${JSON.stringify(url)} && !!document.querySelector('#board canvas') && !document.querySelector('#pause').disabled`, 'Phaser scene is ready');
});

function snapshot() {
  return browser.evaluate(`({
    column: Number(document.querySelector('#board').dataset.column),
    score: parseInt(document.querySelector('#parts').textContent, 10),
    turns: parseInt(document.querySelector('#turns').textContent, 10),
    paused: document.querySelector('#pause').textContent === '继续',
  })`);
}

async function sendBoardKey(code, key, windowsVirtualKeyCode) {
  await browser.evaluate(`document.querySelector('#board').focus()`);
  const params = { code, key, windowsVirtualKeyCode };
  await browser.call('Input.dispatchKeyEvent', { type: 'keyDown', ...params });
  await browser.call('Input.dispatchKeyEvent', { type: 'keyUp', ...params });
}

test('GE-01 browser scores one award for repeated overlap', async () => {
  await browser.click('右移');
  assert.deepEqual(await snapshot(), { column: 1, score: 1, turns: 1, paused: false });
  await browser.click('等待');
  assert.deepEqual(await snapshot(), { column: 1, score: 1, turns: 2, paused: false });
});

test('GE-01 browser awards distinct parts and reports completion', async () => {
  await browser.click('右移');
  await browser.click('右移');
  await browser.click('右移');
  assert.deepEqual(await snapshot(), { column: 3, score: 2, turns: 3, paused: false });
  assert.equal(await browser.evaluate(`document.querySelector('#mission').textContent`), '两个零件已收集。');
});

test('GE-01 browser pause blocks movement and waiting', async () => {
  await browser.click('右移');
  await browser.click('暂停');
  const expected = { column: 1, score: 1, turns: 1, paused: true };
  assert.deepEqual(await snapshot(), expected);
  assert.equal(await browser.evaluate(`[...document.querySelectorAll('[data-move]')].every(button => button.disabled)`), true);
  await sendBoardKey('ArrowRight', 'ArrowRight', 39);
  await sendBoardKey('Space', ' ', 32);
  assert.deepEqual(await snapshot(), expected);
  await browser.click('继续');
  await sendBoardKey('ArrowRight', 'ArrowRight', 39);
  assert.deepEqual(await snapshot(), { column: 2, score: 1, turns: 2, paused: false });
});

test('GE-01 browser restart clears a paused session and restores pickup', async () => {
  await browser.click('右移');
  await browser.click('暂停');
  await browser.click('重开');
  await browser.wait(`document.querySelector('#board').dataset.column === '0' && document.querySelector('#pause').textContent === '暂停'`, 'restarted Phaser scene');
  assert.deepEqual(await snapshot(), { column: 0, score: 0, turns: 0, paused: false });
  await sendBoardKey('ArrowRight', 'ArrowRight', 39);
  assert.deepEqual(await snapshot(), { column: 1, score: 1, turns: 1, paused: false });
});

test('GE-01 browser controls fit a narrow viewport and accept keyboard activation', async () => {
  await browser.call('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 1, mobile: false });
  try {
    await browser.wait(`(() => {
      if (document.documentElement.scrollWidth > innerWidth) return false;
      if (document.querySelector('#board canvas').getBoundingClientRect().right > innerWidth) return false;
      const controls = [...document.querySelectorAll('.direction-pad button')];
      return controls.length === 5 && controls.every(button => {
        const { left, right, width, height } = button.getBoundingClientRect();
        return left >= 0 && right <= innerWidth && width >= 44 && height >= 44;
      });
    })()`, 'Phaser canvas and 44px controls fit a 320px viewport');
    await browser.activate('右移');
    assert.deepEqual(await snapshot(), { column: 1, score: 1, turns: 1, paused: false });
    assert.deepEqual(browser.errors, []);
  } finally {
    await browser.call('Emulation.clearDeviceMetricsOverride');
  }
});
