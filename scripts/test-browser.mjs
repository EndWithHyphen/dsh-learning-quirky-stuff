import { chromium } from 'playwright';
import { build } from 'esbuild';
import { readFile, writeFile, mkdir, mkdtemp, cp } from 'node:fs/promises';
import { join, resolve, extname } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import { LibraryStore } from '../core.js';
import { LearningStore } from '../learning.js';
import { SummaryJobs } from '../model.js';
import { studyFixture } from '../tests/fixture.mjs';
import { infographicFixture } from '../tests/infographic-fixture.mjs';
import { LearningRuntime } from '../server/runtime.js';
import { CaptureServer } from '../capture-server.js';
import { excalidrawChinese } from './excalidraw-locale.mjs';
import { excalidrawCancellation } from './excalidraw-cancellation.mjs';
import { checkQuotePractice } from '../tests/browser/quote-practice.mjs';
import { checkSelectionCapture } from '../tests/browser/selection-capture.mjs';
import {
  checkPageStudy,
  checkCanvasTemplate,
  checkDesktopTemplateInChrome,
  checkManagedPresets,
  testArticleUrl,
  testTemplatePrompt,
  testCommonPrompt,
  canvasTemplatePrompt,
  canvasRequirements,
  caseRequirements,
  casePrompt,
  refinedRequirements,
} from '../tests/browser/page-study.mjs';
import { pageStudyResult } from '../tests/page-study-fixture.mjs';
import { PAGE_STUDY_SCHEMA } from '../server/page-study.js';
import { TEMPLATE_PROMPT_SCHEMA } from '../server/template-prompt.js';
const root = resolve('.'),
  temp = await mkdtemp(join(tmpdir(), 'studyboard-browser-')),
  extension = join(temp, 'extension');
await cp('chrome-extension', extension, {
  recursive: true,
  filter: (src) => !/(?:connection\.json(?:\.bak)?|\.log)$/.test(src),
});
let retryTestCalls = 0;
let trialRetries = 0;
const studyPrompts = [];
const authoringPrompts = [];
const store = await new LibraryStore(join(temp, 'data')).init(),
  learning = await new LearningStore(store).init(),
  runtime = await new LearningRuntime({ llm: { listProviders: () => [] } }, store, learning, {
    web: {
      async read(url) {
        assert.equal(url, testArticleUrl);
        return {
          url,
          title: '通过网址读取的文章',
          kind: 'article',
          blocks: [{ text: '先尝试回忆，再核对资料。' }],
        };
      },
    },
    gateway: {
      async json(options) {
        if (options.schema === TEMPLATE_PROMPT_SCHEMA) {
          authoringPrompts.push(options.prompt);
          assert(!options.prompt.includes('试生成重试样本'));
          if (options.prompt.includes(caseRequirements)) {
            if (authoringPrompts.filter((p) => p.includes(caseRequirements)).length === 1)
              throw new Error('起草暂时失败，可以重试');
            return {
              value: {
                prompt: casePrompt,
                review: { limit: '2', kinds: ['apply'], replacePrompt: true, prompt: '用另一种情境提问。' },
              },
            };
          }
          const revise = options.prompt.includes(refinedRequirements);
          if (revise) assert(options.prompt.includes('每个结论附一句原文。'));
          else assert(options.prompt.includes(canvasRequirements));
          return {
            value: {
              prompt: revise
                ? casePrompt + ' 每个结论附一句原文。'
                : '按实验假设和原文证据分节，说明观察结果能支持什么结论。',
              review: { limit: '0', kinds: [], replacePrompt: false, prompt: '' },
            },
          };
        }
        assert.equal(options.schema.properties.overview, PAGE_STUDY_SCHEMA.properties.overview);
        assert(options.prompt.includes('先尝试回忆，再核对资料。'));
        if (options.prompt.includes('试生成重试样本') && trialRetries++ === 0)
          throw new Error('模型暂时不可用，请重试');
        studyPrompts.push(options.prompt);
        return pageStudyResult(options);
      },
      async text(options) {
        if (options.schema?.properties.concepts)
          return {
            text: JSON.stringify({ ...studyFixture, infographics: [infographicFixture('W01')] }),
            model: { id: 'fixture', name: '画布试用模型' },
          };
        if (options.prompt.includes('用户问题：重试功能验证问题') && retryTestCalls++ === 0)
          throw new Error('模拟首次调用失败');
        return {
          text: '**先独立回忆**，再用证据核对遗漏。',
          model: { id: 'browser-fixture', provider: 'fixture', name: '浏览器测试模型' },
        };
      },
    },
  }).init();
const bridge = new CaptureServer(store, { port: 0 });
const canvasPrompts = [];
const canvasModel = { id: 'fixture', provider: 'fixture', name: '本机测试模型', vision: true };
const canvasJobs = new SummaryJobs(
  {
    attachments: { admitPromptContent: async (content) => content },
    llm: {
      listProviders: () => [{ id: 'fixture' }],
      listModels: async () => [{ id: 'fixture', inputModalities: ['text', 'image'] }],
      async *stream(request) {
        canvasPrompts.push(request.messages[0].content[0].text);
        yield { type: 'text-delta', text: JSON.stringify(studyFixture) };
        yield { type: 'finish', reason: { kind: 'stop' } };
      },
    },
  },
  store,
  { resolveTemplate: (id) => runtime.config.summaryTemplate(id) },
);
bridge.moduleAction = (request) => runtime.execute(request);
await bridge.start();
for (const file of ['options.html', 'options.js'])
  await writeFile(
    join(extension, file),
    (await readFile(join(extension, file), 'utf8')).replaceAll('43127', String(bridge.port)),
  );
const manifest = JSON.parse(await readFile(join(extension, 'manifest.json')));
manifest.host_permissions = ['http://127.0.0.1/*', 'https://reading.example.test/*'];
await writeFile(join(extension, 'manifest.json'), JSON.stringify(manifest));
// Playwright sends key events to page renderers. Expose the registered Chrome command callback only in the QA copy.
await writeFile(join(extension, 'background.js'), '\nglobalThis.__qaCommand = handleCommand;\n', {
  flag: 'a',
});
const base = {
  absWorkingDir: root,
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'chrome116',
  conditions: ['production'],
  define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.css': 'text', '.woff2': 'dataurl', '.woff': 'dataurl', '.ttf': 'dataurl' },
  minify: true,
  plugins: [excalidrawChinese(), excalidrawCancellation()],
};
await build({ ...base, entryPoints: ['tests/browser/entry.jsx'], outfile: join(temp, 'dsh.js') });
await build({
  ...base,
  entryPoints: ['src/chrome-canvas.jsx'],
  outfile: join(extension, 'canvas.js'),
  plugins: [
    {
      name: 'isolated-qa-api',
      setup(b) {
        b.onLoad({ filter: /chrome-canvas\.jsx$/ }, async (args) => ({
          contents: (await readFile(args.path, 'utf8')).replace(
            'api = value;',
            'api = value; window.__qaCanvas = value;',
          ),
          loader: 'jsx',
          resolveDir: join(root, 'src'),
        }));
      },
    },
    ...base.plugins,
  ],
});
const html =
  '<!doctype html><meta charset="utf-8"><style>html,body,#root{margin:0;height:100%;font-family:system-ui}:root{--dsw-alias-bg-layer-1:#fff;--dsw-alias-bg-layer-2:#fafafa;--dsw-alias-border-l1:#eceef0;--dsw-alias-border-l2:#dcdfe2;--dsw-alias-label-primary:#17181b;--dsw-alias-label-secondary:#60656c;--dsw-alias-label-tertiary:#868b93;--dsw-alias-brand-primary:#15161a;--dsw-alias-button-primary-fill:#15161a;--dsw-alias-label-inverse:#fff}</style><div id="root"></div><script src="/dsh.js"></script>';
const web = createServer(async (req, res) => {
  try {
    if (req.url === '/qa-api') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const { method, args } = JSON.parse(Buffer.concat(chunks));
      let value;
      if (method === 'models') value = [canvasModel];
      else if (method === 'startSummary') value = await canvasJobs.start(args[0]);
      else if (method === 'summaryStatus') value = canvasJobs.get(args[0]);
      else if (method === 'cancelSummary') value = canvasJobs.cancel(args[0]);
      else if (method === 'captureInfo') value = bridge.info();
      else if (method === 'capturePairing') {
        const r = args[0];
        value = await bridge.connections[r.action](r.id);
      } else {
        const r = args[0];
        value =
          r.action === 'summaryTask'
            ? canvasJobs.latest(r.id)
            : r.action === 'graph'
              ? { ...(await learning.graph()), aiJob: null }
              : runtime.has(r.action)
                ? await runtime.execute(r)
                : await learning.dispatch(r);
      }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: true, value }));
      return;
    }
    if (req.url === '/') {
      res.setHeader('content-type', 'text/html');
      res.end(html);
      return;
    }
    if (req.url === '/article') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(
        '<!doctype html><title>学习方法测试材料</title><article><h1>主动回忆</h1><p>先尝试回忆，再核对资料。</p><video muted></video></article>',
      );
      return;
    }
    if (req.url === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }
    const path = req.url === '/dsh.js' ? join(temp, 'dsh.js') : join(extension, decodeURIComponent(req.url));
    res.setHeader('content-type', extname(path) === '.js' ? 'text/javascript' : 'application/octet-stream');
    res.end(await readFile(path));
  } catch (error) {
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: { message: error.message } }));
  }
});
await new Promise((resolve) => web.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + web.address().port;
const browser = await chromium.launchPersistentContext(join(temp, 'profile'), {
  channel: 'chromium',
  headless: true,
  viewport: { width: 1280, height: 800 },
  args: [
    '--window-size=1280,800',
    '--disable-extensions-except=' + extension,
    '--load-extension=' + extension,
  ],
});
const errors = [];
let panel;
try {
  const worker = browser.serviceWorkers()[0] || (await browser.waitForEvent('serviceworker')),
    id = worker.url().split('/')[2],
    dsh = await browser.newPage();
  dsh.on('pageerror', (e) => errors.push(e.message));
  await dsh.goto(origin);
  await dsh.getByRole('button', { name: '浏览器快捷笔记', exact: true }).click();
  const options = await browser.newPage();
  options.on('pageerror', (e) => errors.push(e.message));
  await options.goto('chrome-extension://' + id + '/options.html');
  await options.getByRole('button', { name: '连接本机 DSH', exact: true }).click();
  await dsh.getByRole('button', { name: '允许连接', exact: true }).click();
  await options.getByText('已连接并记住此浏览器，以后打开 DSH 会自动连接。', { exact: true }).waitFor();
  assert.equal(bridge.info().clients.length, 1);
  assert.equal(bridge.info().clients[0].extensionId, id);
  const article = await browser.newPage();
  await article.goto(origin + '/article');
  const tab = await options.evaluate(
    async (url) => (await chrome.tabs.query({})).find((tab) => tab.url === url),
    origin + '/article',
  );
  const note = await store.create({ title: '浏览器画布测试', source: { url: origin + '/article' } }),
    context = {
      id: note.id,
      title: note.title,
      url: note.source.url,
      tabId: tab.id,
      windowId: tab.windowId,
      status: 'ready',
    };
  await options.evaluate(
    (context) => chrome.runtime.sendMessage({ action: 'bind-tab-note', context }),
    context,
  );
  const unvisited = await browser.newPage();
  await unvisited.goto(origin + '/article?other-tab');
  const unvisitedTab = await options.evaluate(
    async (url) => (await chrome.tabs.query({})).find((t) => t.url === url),
    origin + '/article?other-tab',
  );
  await options.waitForFunction(
    async (id) => (await chrome.sidePanel.getOptions({ tabId: id })).enabled === false,
    unvisitedTab.id,
  );
  assert.equal((await options.evaluate(() => chrome.sidePanel.getOptions({}))).enabled, false);
  await options.evaluate(async (tabId) => {
    const { openTabPanel } = await import('./tab-notes.js');
    const button = document.createElement('button');
    button.id = 'qa-open-specific-panel';
    button.textContent = '打开测试标签页侧栏';
    button.onclick = () => {
      openTabPanel(tabId).then(
        () => (button.dataset.result = 'opened'),
        (e) => (button.dataset.error = e.message),
      );
    };
    document.body.append(button);
  }, tab.id);
  await options.locator('#qa-open-specific-panel').click();
  await options.waitForFunction(
    () =>
      document.querySelector('#qa-open-specific-panel').dataset.result ||
      document.querySelector('#qa-open-specific-panel').dataset.error,
  );
  assert.equal(await options.locator('#qa-open-specific-panel').getAttribute('data-error'), null);
  const panels = await options.evaluate(
    async (ids) => Promise.all(ids.map((tabId) => chrome.sidePanel.getOptions({ tabId }))),
    [tab.id, unvisitedTab.id],
  );
  assert.equal(panels[0].enabled, true);
  assert.equal(panels[0].path, 'sidepanel.html?tabId=' + tab.id);
  assert.equal(panels[1].enabled, false);
  await options.evaluate((tabId) => chrome.sidePanel.setOptions({ tabId, enabled: false }), tab.id);
  await unvisited.close();
  panel = await browser.newPage();
  panel.on('pageerror', (e) => errors.push(e.message));
  await panel.goto('chrome-extension://' + id + '/sidepanel.html?tabId=' + tab.id);
  await panel.locator('#canvas-loading').waitFor({ state: 'hidden' });
  await panel.waitForFunction(() => window.__qaCanvas);
  assert.equal(await panel.evaluate(() => window.__qaCanvas.getAppState().activeTool.type), 'selection');
  const blank = await panel.locator('.excalidraw').boundingBox();
  await panel.mouse.click(blank.x + blank.width * 0.6, blank.y + 150);
  assert.equal(
    await panel.evaluate(
      () => window.__qaCanvas.getSceneElements().filter((e) => e.type === 'freedraw').length,
    ),
    0,
    'Clicking an empty canvas must not add an accidental ink dot',
  );
  await panel.getByRole('button', { name: '专注画布', exact: true }).click();
  await panel.locator('#focus-learning').click();
  await panel.getByRole('button', { name: /^知识点/ }).click();
  await panel.getByRole('textbox', { name: '知识点 1', exact: true }).fill('先回忆');
  await panel.getByRole('textbox', { name: '知识点 2', exact: true }).fill('再核对');
  await panel.getByRole('button', { name: '选择摆放区域', exact: true }).click();
  const overlay = panel.getByRole('application', { name: '选择学习控件摆放区域' });
  await overlay.click({ position: { x: 350, y: 150 } });
  await overlay.waitFor({ state: 'hidden' });
  await panel.locator('.excalidraw').focus();
  await panel.keyboard.press('Enter');
  await panel.getByRole('textbox', { name: '知识点 1', exact: true }).fill('主动回忆');
  await panel.getByRole('button', { name: '更新并排版', exact: true }).click();
  const layout = await panel.evaluate(() => {
    const a = document.querySelector('.study-tools').getBoundingClientRect(),
      b = document.querySelector('.excalidraw').getBoundingClientRect();
    return { toolbarBottom: a.bottom, canvasTop: b.top };
  });
  assert.ok(layout.toolbarBottom <= layout.canvasTop + 1);
  await panel.locator('#focus-exit').click();
  await panel.getByRole('button', { name: '保存', exact: true }).first().click();
  let saved;
  for (let i = 0; i < 100; i++) {
    saved = await store.read(note.id);
    if (saved.scene.elements.some((e) => e.text === '主动回忆')) break;
    await panel.waitForTimeout(50);
  }
  assert.ok(saved.scene.elements.some((e) => e.text === '主动回忆'));
  await panel.reload();
  await panel.waitForFunction(() => window.__qaCanvas);
  assert.ok(
    await panel.evaluate(() => window.__qaCanvas.getSceneElements().some((e) => e.text === '主动回忆')),
  );
  const libraryPosition = await panel.evaluate(() => {
    const button = document.querySelector('.default-sidebar-trigger').getBoundingClientRect(),
      canvas = document.querySelector('.excalidraw').getBoundingClientRect();
    return { gap: canvas.right - button.right, left: button.left, right: canvas.right };
  });
  assert.ok(libraryPosition.gap < 40, JSON.stringify(libraryPosition));
  await panel.evaluate(() => {
    const api = window.__qaCanvas,
      template = api.getSceneElements().find((e) => e.type === 'text');
    const text = '理解材料时，先找到核心主张和证据，再核对成立条件。'.repeat(40);
    api.updateScene({
      elements: [
        ...api.getSceneElements(),
        {
          ...template,
          id: 'qa-long',
          x: 40,
          y: 600,
          width: 18000,
          height: 25,
          fontSize: 20,
          lineHeight: 1.25,
          text,
          originalText: text,
          containerId: null,
          groupIds: [],
          customData: {},
          autoResize: true,
          angle: 0,
          version: 1,
          versionNonce: 1234,
        },
      ],
      appState: { selectedElementIds: {} },
      captureUpdate: 'IMMEDIATELY',
    });
  });
  await panel.waitForFunction(
    () => window.__qaCanvas.getSceneElements().find((e) => e.id === 'qa-long')?.width < 900,
  );
  await panel.locator('.excalidraw').focus();
  const modifier = await panel.evaluate(() => (/Mac/.test(navigator.platform) ? 'Meta' : 'Control'));
  await panel.keyboard.press(modifier + '+z');
  await panel.waitForFunction(() => {
    const e = window.__qaCanvas.getSceneElements().find((e) => e.id === 'qa-long');
    return !e || e.width > 900;
  });
  await panel.waitForTimeout(150);
  assert.ok(
    await panel.evaluate(() => {
      const e = window.__qaCanvas.getSceneElements().find((e) => e.id === 'qa-long');
      return !e || e.width > 900;
    }),
  );
  await panel.keyboard.press(modifier + '+Shift+z');
  await panel.waitForFunction(
    () => window.__qaCanvas.getSceneElements().find((e) => e.id === 'qa-long')?.width < 900,
  );
  await panel.getByRole('button', { name: '保存', exact: true }).first().click();
  for (let i = 0; i < 100; i++) {
    const persisted = (await store.read(note.id)).scene.elements.find((e) => e.id === 'qa-long');
    if (persisted?.text.includes('\n') && persisted.autoResize === false) break;
    if (i === 99) throw new Error('Wrapped text was not saved: ' + JSON.stringify(persisted));
    await panel.waitForTimeout(50);
  }
  await panel.reload();
  await panel.waitForFunction(() => window.__qaCanvas);
  await panel.waitForFunction(() =>
    window.__qaCanvas
      .getSceneElements()
      .find((e) => e.id === 'qa-long')
      ?.text.includes('\n'),
  );
  await panel.evaluate(() => {
    const api = window.__qaCanvas;
    api.updateScene({
      appState: { selectedElementIds: { 'qa-long': true }, scrollX: 0, scrollY: -500, zoom: { value: 1 } },
    });
  });
  await panel.getByRole('button', { name: '提问 / 备注', exact: true }).click();
  await panel.getByRole('textbox', { name: '提问或备注', exact: true }).fill('核对主张和证据之间的关系');
  await panel.getByRole('button', { name: '留下备注', exact: true }).click();
  await panel
    .locator('.study-comment-message.note')
    .getByText('核对主张和证据之间的关系', { exact: true })
    .waitFor();
  await panel.getByRole('textbox', { name: '提问或备注', exact: true }).fill('如何检查我的理解？');
  await panel.getByRole('button', { name: '问 AI', exact: true }).click();
  await panel
    .locator('.study-comment-message.assistant')
    .getByText('先独立回忆，再用证据核对遗漏。', { exact: true })
    .waitFor();
  assert.equal(await panel.locator('.study-comment-markdown strong').textContent(), '先独立回忆');
  await panel.getByRole('textbox', { name: '提问或备注', exact: true }).fill('重试功能验证问题');
  await panel.getByRole('button', { name: '问 AI', exact: true }).click();
  await panel.locator('.study-comment-notice').filter({ hasText: '模拟首次调用失败' }).waitFor();
  await panel.getByRole('button', { name: '重新提问', exact: true }).click();
  await panel
    .locator('.study-comment-notice')
    .filter({ hasText: '模拟首次调用失败' })
    .waitFor({ state: 'hidden' });
  assert.equal(await panel.locator('.study-comment-message.assistant').count(), 2);
  await panel.getByRole('button', { name: '关闭画布备注', exact: true }).click();
  const beforePin = await panel.locator('.study-comment-pin').boundingBox();
  assert.ok(beforePin);
  await panel.evaluate(() => {
    const api = window.__qaCanvas;
    api.updateScene({
      elements: api
        .getSceneElements()
        .map((e) => (e.id === 'qa-long' ? { ...e, x: e.x + 30, y: e.y + 20, version: e.version + 1 } : e)),
    });
  });
  await panel.waitForFunction(
    (x) => Math.abs(document.querySelector('.study-comment-pin').getBoundingClientRect().left - x - 30) < 2,
    beforePin.x,
  );
  await panel.getByRole('button', { name: '保存', exact: true }).first().click();
  await panel.reload();
  await panel.waitForFunction(() => window.__qaCanvas);
  await panel.getByRole('button', { name: '画布备注列表', exact: true }).click();
  await panel
    .locator('.study-comment-list-item')
    .getByText('核对主张和证据之间的关系', { exact: true })
    .click();
  await panel.locator('.study-comment-message.assistant').first().waitFor();
  await panel.getByRole('button', { name: '标记已解决', exact: true }).click();
  await panel.getByRole('button', { name: '重新打开', exact: true }).waitFor();
  await panel.getByRole('button', { name: '重新打开', exact: true }).click();
  await panel.getByRole('textbox', { name: '提问或备注', exact: true }).waitFor();
  await panel.setViewportSize({ width: 440, height: 800 });
  const commentBox = await panel.getByRole('dialog', { name: '画布提问与备注' }).boundingBox();
  assert.ok(commentBox.x >= 0 && commentBox.x + commentBox.width <= 440);
  await panel.screenshot({ path: join(temp, 'comments-narrow.png') });
  await panel.setViewportSize({ width: 1280, height: 800 });
  await panel.getByRole('button', { name: '关闭画布备注', exact: true }).click();
  await panel.evaluate(() => {
    const api = window.__qaCanvas,
      target = api.getSceneElements().find((e) => e.type === 'rectangle');
    api.updateScene({ appState: { selectedElementIds: { [target.id]: true } } });
  });
  await panel.getByRole('button', { name: '提问 / 备注', exact: true }).click();
  await panel.getByRole('textbox', { name: '提问或备注', exact: true }).fill('待删除草稿');
  await panel.getByRole('button', { name: '全部', exact: true }).click();
  await panel.getByRole('button', { name: '删除草稿：待删除草稿', exact: true }).click();
  await panel.getByRole('button', { name: '撤销删除', exact: true }).waitFor();
  assert.equal(await panel.getByText('待删除草稿', { exact: true }).count(), 0);
  await panel.getByRole('button', { name: '撤销删除', exact: true }).click();
  await panel.getByText('待删除草稿', { exact: true }).waitFor();
  await panel.getByRole('button', { name: '删除草稿：待删除草稿', exact: true }).click();
  await panel.getByRole('button', { name: '撤销删除', exact: true }).waitFor();
  await panel.reload();
  await panel.waitForFunction(() => window.__qaCanvas);
  await panel.getByRole('button', { name: '画布备注列表', exact: true }).click();
  await panel.getByText('核对主张和证据之间的关系', { exact: true }).waitFor();
  assert.equal(await panel.getByText('待删除草稿', { exact: true }).count(), 0);
  await panel.getByRole('button', { name: '关闭画布备注', exact: true }).click();
  if (process.platform === 'darwin') {
    const dataURL = await panel.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 680;
      canvas.height = 180;
      const context = canvas.getContext('2d');
      context.fillStyle = 'white';
      context.fillRect(0, 0, 680, 180);
      context.fillStyle = 'black';
      context.font = '42px sans-serif';
      context.fillText('先回忆，再核对资料', 25, 100);
      return canvas.toDataURL();
    });
    const recognized = await runtime.native.read(Buffer.from(dataURL.split(',')[1], 'base64'));
    assert.ok(recognized.lines.some((line) => line.text.includes('回忆')));
  }
  // A single knowledge card has many native elements; it must still count as one content block.
  const templates = (await store.read(note.id)).scene.elements,
    textTemplate = templates.find((e) => e.type === 'text'),
    boxTemplate = templates.find((e) => e.type === 'rectangle'),
    oldText = '阅读材料时先明确问题，再核对证据与适用条件。'.repeat(16),
    oldNote = await store.create({ title: '旧笔记长文字自动整理', source: { url: origin + '/article' } });
  await store.save({
    id: oldNote.id,
    baseRevision: 0,
    scene: {
      appState: {},
      files: {},
      elements: [
        ...Array.from({ length: 11 }, (_, i) => ({
          ...textTemplate,
          id: 'old-card-' + i,
          x: 40,
          y: 30 + i * 26,
          width: 250,
          height: 20,
          fontSize: 16,
          text: '卡片中的内容 ' + (i + 1),
          originalText: '卡片中的内容 ' + (i + 1),
          groupIds: ['old-card-group'],
          containerId: null,
          autoResize: true,
          isDeleted: false,
          index: null,
          customData: { studyboard: { widgetId: 'old-card' } },
          version: 1,
          versionNonce: 100 + i,
        })),
        {
          ...boxTemplate,
          id: 'old-picture-placeholder',
          x: 400,
          y: 30,
          width: 200,
          height: 300,
          groupIds: [],
          boundElements: [],
          customData: {},
          isDeleted: false,
          index: null,
          version: 1,
          versionNonce: 201,
        },
        {
          ...textTemplate,
          id: 'old-long-text',
          x: 40,
          y: 400,
          width: 6100,
          height: 23,
          fontSize: 20,
          lineHeight: 1.15,
          text: oldText,
          originalText: oldText,
          groupIds: [],
          containerId: null,
          customData: {},
          autoResize: true,
          isDeleted: false,
          index: null,
          version: 1,
          versionNonce: 202,
        },
      ],
    },
  });
  await panel.close();
  await options.evaluate((context) => chrome.runtime.sendMessage({ action: 'bind-tab-note', context }), {
    ...context,
    id: oldNote.id,
    title: oldNote.title,
  });
  panel = await browser.newPage();
  panel.on('pageerror', (e) => errors.push(e.message));
  await panel.goto('chrome-extension://' + id + '/sidepanel.html?tabId=' + tab.id);
  await panel.waitForFunction(() =>
    window.__qaCanvas
      ?.getSceneElements()
      .find((e) => e.id === 'old-long-text')
      ?.text.includes('\n'),
  );
  await panel.waitForFunction(() => window.__qaCanvas.getAppState().zoom.value > 0.12);
  assert.equal(
    await panel.evaluate(
      () => window.__qaCanvas.getSceneElements().find((e) => e.id === 'old-long-text').width,
    ),
    640,
  );
  await panel.getByRole('button', { name: '保存', exact: true }).first().click();
  for (let i = 0; i < 100; i++) {
    const persisted = (await store.read(oldNote.id)).scene.elements.find((e) => e.id === 'old-long-text');
    if (persisted?.autoResize === false && persisted.text.includes('\n')) break;
    if (i === 99) throw new Error('Automatic opening layout did not persist');
    await panel.waitForTimeout(50);
  }
  await mkdir('dist/qa', { recursive: true });
  await panel.screenshot({ path: 'dist/qa/browser-smoke.png' });
  await checkQuotePractice(panel, dsh, oldNote.title, oldText);
  await checkPageStudy(panel, article, dsh, learning);
  assert.equal(studyPrompts.filter((prompt) => prompt.includes(testTemplatePrompt)).length, 2);
  assert.equal(studyPrompts.filter((prompt) => prompt.includes(testCommonPrompt)).length, 2);
  await checkCanvasTemplate(dsh, store);
  assert.equal(canvasPrompts.length, 1);
  for (const text of [canvasTemplatePrompt, testCommonPrompt, '关注实验的条件。'])
    assert(canvasPrompts[0].includes(text));
  await checkDesktopTemplateInChrome(panel, dsh, learning);
  assert.equal(authoringPrompts.filter((p) => p.includes(caseRequirements)).length, 2);
  assert.equal(authoringPrompts.filter((p) => p.includes(refinedRequirements)).length, 1);
  assert.equal(authoringPrompts.filter((p) => p.includes(canvasRequirements)).length, 2);
  assert(studyPrompts.some((prompt) => prompt.includes(casePrompt + ' 每个结论附一句原文。')));
  await checkManagedPresets(panel, dsh, runtime);
  await checkSelectionCapture({ panel, article, options, tab, store, learning, note: oldNote, dsh });
  await dsh.getByRole('button', { name: '断开此连接', exact: true }).click();
  await dsh.getByText('尚未连接浏览器。', { exact: true }).waitFor();
  assert.equal(bridge.info().clients.length, 0);
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      ok: true,
      pairing: true,
      tabScopedSidePanel: true,
      revoke: true,
      canvasCreateEditSaveReload: true,
      verbatimQuotePractice: true,
      webpageSelectionAndReview: true,
      excerptShortcutsAndCanvasConversion: true,
      webpageStudyAndReview: true,
      summaryTemplateSelectionAndHistory: true,
      toolbarOutsideCanvas: true,
      libraryAligned: true,
      longTextWrapPersists: true,
      existingLongTextWithGroupedCardWrapsOnOpen: true,
      componentComments: true,
      commentAnchorFollowsMove: true,
      commentDraftDeleteUndoPersists: true,
      markdownAndSuccessfulRetry: true,
    }),
  );
} catch (error) {
  await mkdir('dist/qa', { recursive: true });
  if (panel) await panel.screenshot({ path: 'dist/qa/browser-failure.png' });
  if (panel)
    await writeFile(
      'dist/qa/browser-state.json',
      JSON.stringify(
        await panel.evaluate(() => ({
          elements: window.__qaCanvas?.getSceneElements(),
          state: {
            width: window.__qaCanvas?.getAppState().width,
            zoom: window.__qaCanvas?.getAppState().zoom,
          },
        })),
        null,
        2,
      ),
    );
  throw error;
} finally {
  await browser.close();
  await canvasJobs.dispose();
  await runtime.dispose();
  await bridge.close();
  web.closeAllConnections();
  await new Promise((resolve) => web.close(resolve));
}
