import assert from 'node:assert/strict';

export async function waitForLocatedQuote(panel, id) {
  await panel
    .waitForFunction(
      (id) => {
        const api = window.__qaCanvas,
          e = api?.getSceneElements().find((e) => e.id === id);
        if (!e) return false;
        const s = api.getAppState(),
          z = s.zoom.value,
          stage = document.querySelector('.canvas-engine');
        const x = (e.x + s.scrollX) * z,
          y = (e.y + s.scrollY) * z;
        return (
          s.selectedElementIds[id] &&
          z >= 0.45 &&
          x >= -2 &&
          x < stage.clientWidth &&
          y >= -2 &&
          y < stage.clientHeight - 18
        );
      },
      id,
      { timeout: 12000 },
    )
    .catch(async (cause) => {
      const state = await panel.evaluate(async (id) => {
        const api = window.__qaCanvas,
          s = api?.getAppState(),
          e = api?.getSceneElements().find((item) => item.id === id);
        const tabId = new URL(location.href).searchParams.get('tabId');
        const binding = (await chrome.storage.session.get('reading-tab:' + tabId))['reading-tab:' + tabId];
        const latestKey = 'latest-web-quote:' + binding?.id,
          seenKey = 'seen-web-quote:' + binding?.id;
        const records = await chrome.storage.local.get([latestKey, seenKey]);
        const recent = records[latestKey];
        return {
          matchesRecent: recent?.elementId === id,
          acknowledged: records[seenKey] === recent?.elementId,
          interaction: !!(s?.editingTextElement || s?.openDialog || s?.openPopup || s?.newElement),
          selection: Object.keys(s?.selectedElementIds || {}),
          mode: document.querySelector('[role=tab][aria-selected=true]')?.id,
          found: !!e,
          selected: !!s?.selectedElementIds[id],
          zoom: s?.zoom.value,
          x: e && (e.x + s.scrollX) * s.zoom.value,
          y: e && (e.y + s.scrollY) * s.zoom.value,
          notice: document.querySelector('#status')?.textContent,
          error: document.querySelector('#error')?.textContent,
        };
      }, id);
      throw new Error('Quote not visible: ' + JSON.stringify(state), { cause });
    });
}

export async function checkPanelLayout(panel, note, captureQuote) {
  const original = panel.viewportSize();
  const source = panel.locator('#source');
  assert.equal(await source.getAttribute('href'), note.source.url);
  assert.equal(await source.getAttribute('title'), note.source.url);
  assert.equal(await panel.locator('#source-host').textContent(), new URL(note.source.url).hostname);
  assert.equal(await panel.locator('#title').getAttribute('title'), note.title);
  let quoteId;
  const samples = [
    '记住一个观点，先试着不用原文把它讲清楚。讲不下去的地方，就是下一次复习的起点。',
    '隔一天再试着回答同一个问题，用回忆检验上一次学习留下了什么。',
    '对照原文时记下遗漏的条件，下一次就从这个条件开始复述。',
  ];
  for (const [i, width] of [740, 360, 320].entries()) {
    await panel.setViewportSize({ width, height: 760 });
    quoteId = await captureQuote(samples[i]);
    await waitForLocatedQuote(panel, quoteId);
    assert.equal(await panel.getByRole('button', { name: /定位金句|查看金句/ }).count(), 0);
    await panel.bringToFront();
    const picker = panel.getByRole('combobox', { name: '总结模板', exact: true });
    await picker.selectOption('recall');
    await panel.locator('#capture-full').focus();
    await panel.keyboard.press('Tab');
    assert(await picker.evaluate((e) => e === document.activeElement && e.matches(':focus-visible')));
    const controls = await panel.evaluate(() => {
      const select = document.querySelector('#study-template'),
        go = document.querySelector('#study-current-page');
      const a = select.getBoundingClientRect(),
        b = go.getBoundingClientRect(),
        style = getComputedStyle(select);
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.font = style.font;
      return {
        textFits:
          select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) >=
          ctx.measureText(select.selectedOptions[0].text).width,
        gap: b.left - a.right,
        offset: b.top - a.top,
        heights: b.height - a.height,
        ring: parseFloat(style.outlineWidth),
        inset: parseFloat(style.outlineOffset),
        selected: select.value,
      };
    });
    assert.equal(controls.selected, 'recall');
    assert(controls.textFits, 'The selected built-in template name should be readable in full');
    assert(
      controls.gap >= 4 && Math.abs(controls.offset) < 1 && Math.abs(controls.heights) < 1,
      JSON.stringify(controls),
    );
    assert(
      controls.ring >= 2 && controls.inset <= -controls.ring,
      'Keyboard focus fits inside the template selector',
    );
    if (width === 360)
      await panel.locator('#study-actions').screenshot({ path: 'dist/qa/summary-template-selected.png' });
    const metrics = await panel.evaluate(() => {
      const rect = (s) => document.querySelector(s).getBoundingClientRect();
      return {
        pageWidth: document.documentElement.scrollWidth,
        width: innerWidth,
        editorTop: rect('.canvas-engine').top,
        editorHeight: rect('.canvas-engine').height,
        toolbarBottom: rect('.study-tools').bottom,
        actionsRight: rect('#canvas-actions').right,
        templateRight: rect('#study-template').right,
      };
    });
    assert(
      metrics.pageWidth <= width + 1 && metrics.actionsRight <= width && metrics.templateRight <= width,
      JSON.stringify(metrics),
    );
    assert(
      metrics.toolbarBottom <= metrics.editorTop + 1 && metrics.editorHeight >= 420,
      JSON.stringify(metrics),
    );
    assert(
      metrics.editorHeight >= 760 * (width >= 700 ? 0.67 : width >= 360 ? 0.6 : 0.55),
      JSON.stringify(metrics),
    );
    const toolbar = panel.getByRole('toolbar', { name: '画布工具' });
    const frame = toolbar.getByRole('button', { name: '画框', exact: true }),
      fit = toolbar.getByRole('button', { name: '全览', exact: true });
    assert.notEqual(
      await frame.locator('path').getAttribute('d'),
      await fit.locator('path').getAttribute('d'),
    );
    assert(await fit.getByText('全览', { exact: true }).isVisible());
    if (width !== 320) {
      await panel.mouse.move(1, 1);
      await panel.screenshot({ path: 'dist/qa/reading-panel-' + width + '.png' });
    }
  }
  await panel.locator('#panel-menu summary').click();
  await panel.getByRole('link', { name: '连接设置' }).waitFor();
  await panel.keyboard.press('Escape');
  assert.equal(await panel.locator('#panel-menu').getAttribute('open'), null);
  await panel.getByRole('tab', { name: '随手记' }).click();
  assert.equal(await panel.locator('#canvas-actions').isVisible(), false);
  await panel.getByRole('tab', { name: '材料预览' }).click();
  await panel.getByRole('button', { name: '读取当前页面' }).waitFor();
  await panel.getByRole('tab', { name: '手写画布' }).click();
  await waitForLocatedQuote(panel, quoteId);
  await panel.emulateMedia({ colorScheme: 'dark' });
  await panel.locator('.excalidraw.theme--dark').waitFor();
  await panel.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await panel.screenshot({ path: 'dist/qa/reading-panel-dark.png' });
  await panel.emulateMedia({ colorScheme: 'light' });
  await panel.setViewportSize(original);
}

export async function checkDockLayout(page, options, context, captureQuote) {
  const previous = page.viewportSize();
  await page.setViewportSize({ width: 740, height: 760 });
  await page.bringToFront();
  const response = await options.evaluate(
    (context) => chrome.runtime.sendMessage({ action: 'open-bottom', context }),
    context,
  );
  assert.equal(response?.ok, true, response?.error);
  const frame = page.frames().find((f) => f.url().includes('sidepanel.html?surface=bottom'));
  assert(frame);
  await frame.getByRole('tab', { name: '材料预览' }).click();
  const fromDock = await captureQuote('等一等再复习，看看哪些细节还记得。');
  await frame.locator('.canvas-engine .excalidraw').waitFor();
  await waitForLocatedQuote(frame, fromDock);
  assert.equal(await frame.getByRole('tab', { name: '手写画布' }).getAttribute('aria-selected'), 'true');
  for (const width of [740, 360]) {
    await page.setViewportSize({ width, height: 760 });
    await frame.waitForFunction((width) => Math.abs(innerWidth - width) < 3, width);
    const box = await frame.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      w: innerWidth,
      h: document.querySelector('.canvas-engine').getBoundingClientRect().height,
    }));
    assert(box.scroll <= box.w + 1 && box.h > 100, JSON.stringify(box));
  }
  await frame.getByRole('button', { name: '关闭底部笔记', exact: true }).click();
  await page.waitForFunction(() => !document.getElementById('__studyboard_bottom'));
  await page.setViewportSize(previous);
}
