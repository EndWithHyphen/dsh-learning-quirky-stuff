import assert from 'node:assert/strict';
export const testArticleUrl = 'https://example.test/page-study';
export const testTemplatePrompt = '给课堂复述写一份提纲，每个要点配上材料中的依据。';
export const testCommonPrompt = '每个术语首次出现时补上英文名称。';
export const canvasTemplatePrompt = '先写出本次的假设，再按观察结果整理证据。';
export const canvasRequirements = '我想把实验笔记整理成假设和证据，只总结，不出题。';
export const caseRequirements = '读案例时帮我理清条件和结论，再用两个新情境考我。';
export const casePrompt = '先交代案例要解决的问题，再从材料中找出适用条件、采取的措施和结论。';
export const refinedRequirements = '保留刚改过的写法，这次只生成总结。';

async function closeManager(manager) {
  await manager.getByRole('heading', { name: '管理总结模板', exact: true }).waitFor();
  await manager.getByRole('button', { name: '关闭', exact: true }).click();
  await manager.waitFor({ state: 'hidden' });
}

export async function checkManagedPresets(panel, dsh, runtime) {
  const page = await dsh.context().newPage();
  try {
    await page.goto(dsh.url());
    await page.getByRole('button', { name: /材料预览/ }).click();
    const picker = page.getByRole('combobox', { name: '总结模板', exact: true });
    await page.getByRole('button', { name: '管理模板', exact: true }).click();
    const manager = page.getByRole('dialog', { name: '管理总结模板' });
    const managed = manager.getByLabel('管理中的模板');
    const edit = manager.getByRole('button', { name: '编辑模板', exact: true });
    assert.equal(await managed.inputValue(), 'default');
    const originalDefault = await manager.getByLabel('模板提示词').inputValue();
    await edit.click();
    await manager.getByLabel('模板名称').fill('默认讲义');
    await manager.getByRole('button', { name: '保存模板', exact: true }).click();
    assert.equal(await managed.inputValue(), 'default');
    assert.equal(await manager.getByLabel('模板提示词').inputValue(), originalDefault);
    assert.equal(runtime.config.summaryTemplate('default').prompt, '');
    await managed.selectOption('recall');
    const originalRecall = await manager.getByLabel('模板提示词').inputValue();
    await edit.click();
    await manager.getByLabel('模板提示词').fill('临时修改');
    await page.keyboard.press('Escape');
    assert.equal(await managed.inputValue(), 'recall');
    assert.equal(await manager.getByLabel('模板提示词').inputValue(), originalRecall);
    await edit.click();
    await manager.getByLabel('模板名称').fill('我的速记复习');
    await manager.getByLabel('模板提示词').fill('列出可直接复述的关键事实和证据。');
    await manager.getByLabel('复习题量').selectOption('0');
    await manager.getByRole('button', { name: '保存模板', exact: true }).click();
    assert.equal(await managed.inputValue(), 'recall');
    assert.equal(await manager.getByLabel('模板提示词').inputValue(), '列出可直接复述的关键事实和证据。');
    await manager.screenshot({ path: 'dist/qa/dsh-template-manager.png' });
    await page.keyboard.press('Escape');
    await manager.waitFor({ state: 'hidden' });
    assert.equal(await picker.inputValue(), 'recall');
    assert.equal(await picker.locator('option[value="recall"]').count(), 1);
    await panel.bringToFront();
    const chromePicker = panel.getByRole('combobox', { name: '总结模板', exact: true });
    await chromePicker
      .getByRole('option', { name: '我的速记复习', exact: true })
      .waitFor({ state: 'attached' });
    await chromePicker.selectOption('recall');
    await panel.getByRole('button', { name: '总结当前网页', exact: true }).click();
    const study = panel.getByRole('region', { name: '网页学习总结' });
    await study.getByText(/总结模板 · 我的速记复习 · v2/).waitFor();
    assert.equal(await study.getByRole('heading', { name: '回忆自测' }).count(), 0);
  } finally {
    await page.close();
  }
}

export async function checkDesktopTemplateInChrome(panel, dsh, learning) {
  const picker = panel.getByRole('combobox', { name: '总结模板', exact: true });
  const page = await dsh.context().newPage();
  try {
    await page.goto(dsh.url());
    await page.getByRole('button', { name: /材料预览/ }).click();
    const desktopPicker = page.getByRole('combobox', { name: '总结模板', exact: true });
    const dialog = page.getByRole('dialog', { name: '管理总结模板' });
    await desktopPicker.selectOption(':new');
    await dialog.getByLabel('模板名称').fill('案例练习');
    await dialog.getByLabel('模板要求').fill(caseRequirements);
    await dialog
      .getByLabel('试用文本')
      .fill('先尝试回忆，再核对资料。用同一段材料对比两个模板。试生成重试样本');
    await dialog.getByRole('button', { name: '起草并试生成', exact: true }).click();
    await dialog.getByRole('alert').filter({ hasText: '起草暂时失败' }).waitFor();
    assert.equal(await dialog.getByLabel('模板提示词').inputValue(), '');
    await dialog.getByRole('button', { name: '起草并试生成', exact: true }).click();
    await dialog.getByRole('alert').filter({ hasText: '模型暂时不可用' }).waitFor();
    assert.equal(await dialog.getByLabel('模板提示词').inputValue(), casePrompt);
    assert.equal(await dialog.getByLabel('复习题量').inputValue(), '2');
    assert(await dialog.getByLabel('应用题', { exact: true }).isChecked());
    assert.equal(await dialog.getByLabel('回忆题', { exact: true }).isChecked(), false);
    await dialog.getByRole('button', { name: '试生成', exact: true }).click();
    const trial = dialog.getByRole('article', { name: '试生成结果' });
    await trial.getByRole('heading', { name: '复习题 · 2' }).waitFor();
    await dialog.getByText('查看本次提示词', { exact: true }).click();
    await dialog.getByText(casePrompt, { exact: true }).waitFor();
    assert.equal(await picker.getByRole('option', { name: '案例练习' }).count(), 0);
    assert.equal(await trial.getByRole('button', { name: /加入.*复习/ }).count(), 0);
    await trial.getByText('参考答案', { exact: true }).first().click();
    await trial.getByText('合上文章，复述后再核对。', { exact: true }).waitFor();
    await dialog.screenshot({ path: 'dist/qa/dsh-template-trial.png' });
    await dialog.getByRole('button', { name: '返回修改' }).click();
    assert.equal(await dialog.getByLabel('出题要求（选填）').inputValue(), '用另一种情境提问。');
    await dialog.getByLabel('模板提示词').fill(casePrompt + ' 每个结论附一句原文。');
    await dialog.getByLabel('复习题量').selectOption('0');
    await dialog.getByRole('button', { name: '试生成', exact: true }).click();
    await trial.getByRole('heading', { name: '试用文本' }).waitFor();
    assert.equal(await trial.getByRole('region', { name: '试生成复习题' }).count(), 0);
    await dialog.getByRole('button', { name: '返回修改' }).click();
    await dialog.getByLabel('复习题量').selectOption('2');
    await dialog.getByRole('button', { name: '保存模板', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    const id = await desktopPicker.inputValue();
    const desktopOptions = await desktopPicker
      .locator('option')
      .evaluateAll((options) =>
        options.filter((o) => o.value !== ':new').map((o) => [o.value, o.textContent]),
      );
    await panel.bringToFront();
    await picker.selectOption(id);
    assert.deepEqual(
      await picker.locator('option').evaluateAll((options) => options.map((o) => [o.value, o.textContent])),
      desktopOptions,
    );
    const study = panel.getByRole('region', { name: '网页学习总结' });
    await panel.getByRole('button', { name: '总结当前网页', exact: true }).click();
    await study.getByText(/总结模板 · 案例练习/).waitFor();
    assert.equal(await study.locator('details').count(), 2);
    const second = study.locator('details').nth(1);
    await second.locator('summary').click();
    await second.getByRole('button', { name: '只加入本题' }).click();
    await study.getByRole('status').filter({ hasText: '1 道自测题已加入今日复习。' }).waitFor();
    const [card] = (await learning.dashboard()).cards.filter(
      (c) => c.question === '核对原文发现遗漏后，下一步怎么做？',
    );
    assert.equal(card.origin.questionIndex, 1);
    assert.equal(card.kind, 'apply');
    await page.getByLabel('已导入材料').selectOption(card.sourceRefs[0].materialId);
    const saved = page.getByRole('region', { name: '网页学习总结' });
    await saved.getByText(/总结模板 · 案例练习/).waitFor();
    await saved.locator('details').nth(1).locator('summary').click();
    assert(await saved.getByRole('button', { name: '已加入复习', exact: true }).isDisabled());
    await saved.getByRole('button', { name: '全部加入今日复习' }).click();
    await saved.getByText('2 道自测题已加入今日复习。').waitFor();
    assert.equal((await learning.dashboard()).cards.filter((c) => c.origin?.id === card.origin.id).length, 2);
    await page.bringToFront();
    await page.getByRole('button', { name: '管理模板', exact: true }).click();
    await dialog.getByRole('button', { name: '编辑模板' }).click();
    await dialog.getByLabel('模板名称').fill('案例精读');
    await dialog.getByLabel('模板要求').fill(refinedRequirements);
    assert(await dialog.getByRole('button', { name: '保存模板', exact: true }).isDisabled());
    await dialog.getByRole('button', { name: '起草并试生成', exact: true }).click();
    await trial.getByRole('heading', { name: '主动回忆', exact: true }).first().waitFor();
    assert.equal(await trial.getByRole('region', { name: '试生成复习题' }).count(), 0);
    await dialog.getByRole('button', { name: '保存模板' }).click();
    await closeManager(dialog);
    await panel.bringToFront();
    await picker.getByRole('option', { name: '案例精读' }).waitFor({ state: 'attached' });
    assert.equal(await picker.inputValue(), id);
    await panel.getByRole('button', { name: '总结当前网页', exact: true }).click();
    await study.getByText(/总结模板 · 案例精读 · v2/).waitFor();
    assert.equal(await study.getByRole('heading', { name: '回忆自测' }).count(), 0);
    assert.equal(await study.getByRole('button', { name: /加入.*复习/ }).count(), 0);
    await saved.getByText(/总结模板 · 案例练习 · 共用提示词/).waitFor();
    await page.bringToFront();
    await desktopPicker.selectOption(':new');
    await dialog.getByLabel('模板名称').fill('仅试用的草稿');
    await dialog.getByLabel('模板提示词').fill('只摘出材料的关键定义。');
    await dialog.getByLabel('复习题量').selectOption('0');
    await dialog.getByRole('button', { name: '试生成', exact: true }).click();
    await trial.getByText('先尝试回忆，再核对资料，能发现遗漏。', { exact: true }).first().waitFor();
    await dialog.getByRole('button', { name: '关闭', exact: true }).click();
    assert.equal(await desktopPicker.inputValue(), id);
    assert.equal(await desktopPicker.getByRole('option', { name: '仅试用的草稿' }).count(), 0);
  } finally {
    await page.close();
  }
}

export async function checkCanvasTemplate(dsh, store) {
  const board = await store.create({ title: '模板测试笔记', source: { url: testArticleUrl } });
  await store.dispatch({
    action: 'saveWebNotes',
    id: board.id,
    url: testArticleUrl,
    baseVersion: 0,
    text: '先回忆，再核对资料。',
  });
  const page = await dsh.context().newPage();
  try {
    await page.goto(dsh.url());
    await page.getByRole('heading', { name: board.title, exact: true }).click();
    await page.getByRole('button', { name: /^AI\s*总结$/ }).click();
    const picker = page.getByRole('combobox', { name: '总结模板', exact: true });
    assert.equal(await picker.inputValue(), 'default');
    await page.getByRole('button', { name: '管理模板', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '管理总结模板' });
    assert.match(await dialog.getByLabel('模板提示词').inputValue(), /先形成整体理解/);
    await dialog.getByRole('button', { name: '关闭', exact: true }).click();
    await picker.selectOption(':new');
    await dialog.getByText('起草模型 · 本机测试模型', { exact: true }).waitFor();
    await dialog.getByLabel('模板提示词').fill('按时间顺序记下实验步骤。');
    await dialog.getByLabel('模板要求').fill(canvasRequirements);
    await dialog.getByRole('button', { name: '生成提示词', exact: true }).click();
    await dialog.getByRole('button', { name: '试生成', exact: true }).waitFor();
    assert.equal(await dialog.getByLabel('复习题量').inputValue(), '0');
    assert.equal(await dialog.getByRole('article', { name: '试生成结果' }).count(), 0);
    await dialog.screenshot({ path: 'dist/qa/dsh-template-prompt.png' });
    await dialog.getByRole('button', { name: '撤销起草', exact: true }).click();
    assert.equal(await dialog.getByLabel('模板提示词').inputValue(), '按时间顺序记下实验步骤。');
    assert.equal(await dialog.getByLabel('复习题量').inputValue(), 'auto');
    await dialog.getByRole('button', { name: '生成提示词', exact: true }).click();
    await dialog.getByRole('button', { name: '撤销起草', exact: true }).waitFor();
    await dialog.getByLabel('模板提示词').fill(canvasTemplatePrompt);
    await dialog.getByRole('button', { name: '试生成', exact: true }).click();
    const trial = dialog.getByRole('article', { name: '试生成结果' });
    await trial.getByText('把知识从记忆中提取出来。', { exact: true }).waitFor();
    await trial.getByRole('img', { name: '开放表达怎样转化为共同判断' }).waitFor();
    assert.equal(await trial.getByRole('region', { name: '试生成复习题' }).count(), 0);
    assert.equal((await store.read(board.id)).summaries.length, 0);
    await dialog.getByRole('button', { name: '保存模板', exact: true }).click();
    assert.equal(
      await dialog.getByLabel('模板名称').evaluate((node) => node === document.activeElement),
      true,
    );
    await dialog.getByLabel('模板名称').fill('实验讲义');
    await dialog.getByRole('button', { name: '保存模板', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.getByLabel('学习目标').fill('关注实验的条件。');
    await page.getByRole('button', { name: '生成AI总结', exact: true }).click();
    await page
      .locator('.sb-study-title')
      .getByText(/实验讲义/)
      .waitFor();
    const saved = (await store.read(board.id)).summaries[0];
    assert.equal(saved.template.prompt, canvasTemplatePrompt);
    assert.equal(saved.template.common.prompt, testCommonPrompt);
    assert.deepEqual(saved.study.questions, []);
    assert.equal(await page.getByRole('heading', { name: '自测与复习' }).count(), 0);
  } finally {
    await page.close();
  }
}

export async function checkPageStudy(panel, article, dsh, learning) {
  await panel.getByRole('button', { name: '总结当前网页' }).click();
  const study = panel.getByRole('region', { name: '网页学习总结' });
  await study.getByText('记忆提示 · 合上回忆，打开核对').waitFor();
  const question = study.locator('details').filter({ hasText: '回忆之后怎样发现遗漏？' });
  assert.equal(await question.getByText('对照原文核对遗漏。').isVisible(), false);
  await question.locator('summary').click();
  await question.getByText('对照原文核对遗漏。').waitFor();
  await question.getByRole('button', { name: /查看来源/ }).click();
  await article.waitForFunction(() =>
    [...document.querySelectorAll('p')].some((p) => p.style.outline.includes('solid')),
  );
  await study.getByRole('button', { name: '将自测题加入今日复习' }).click();
  await study.getByRole('status').filter({ hasText: '1 道自测题已加入今日复习。' }).waitFor();
  const dashboard = await learning.dashboard();
  const enrolled = dashboard.cards.filter((c) => c.question === '回忆之后怎样发现遗漏？');
  assert.equal(enrolled.length, 1);
  await panel.reload();
  await panel.getByRole('tab', { name: '材料预览' }).click();
  await study.getByText('记忆提示 · 合上回忆，打开核对').waitFor();
  await panel.getByText('手动导入正文或字幕', { exact: true }).click();
  await panel
    .getByRole('textbox', { name: '粘贴正文或字幕' })
    .fill('先尝试回忆，再核对资料。\n\n这是手动选取的原文。');
  await panel.getByRole('button', { name: '总结粘贴内容' }).click();
  await study.getByText('本次总结仅覆盖已读取的部分正文或字幕。').waitFor();
  await dsh.getByRole('button', { name: /材料预览/ }).click();
  await dsh.getByLabel('已导入材料').selectOption(enrolled[0].sourceRefs[0].materialId);
  const saved = dsh.getByRole('region', { name: '网页学习总结' });
  await saved.getByText('记忆提示 · 合上回忆，打开核对').waitFor();
  assert(await saved.getByRole('button', { name: '已加入复习' }).isDisabled());
  assert.equal(
    (await learning.dashboard()).cards.filter((c) => c.question === '回忆之后怎样发现遗漏？').length,
    1,
  );
  await dsh.getByRole('textbox', { name: '材料网址' }).fill(testArticleUrl);
  await dsh.getByRole('button', { name: '总结网页', exact: true }).click();
  await dsh.getByRole('heading', { name: '通过网址读取的文章', exact: true }).waitFor();
  await saved.getByText('记忆提示 · 合上回忆，打开核对').waitFor();
  assert.equal(await dsh.getByRole('link', { name: '打开原网页 ↗' }).getAttribute('href'), testArticleUrl);
  const picker = dsh.getByRole('combobox', { name: '总结模板', exact: true });
  assert.equal(await picker.inputValue(), 'default');
  await dsh.getByRole('button', { name: '管理模板', exact: true }).click();
  const manager = dsh.getByRole('dialog', { name: '管理总结模板' });
  assert.match(await manager.getByLabel('模板提示词').inputValue(), /overview/);
  await manager.getByRole('button', { name: '复制为新模板' }).click();
  await manager.getByLabel('模板名称').fill('课堂提纲');
  await manager.getByLabel('模板提示词').fill(testTemplatePrompt);
  await manager.getByRole('button', { name: '保存模板' }).click();
  await closeManager(manager);
  const customId = await picker.inputValue();
  assert.notEqual(customId, 'default');
  await dsh.getByRole('button', { name: '生成学习总结', exact: true }).click();
  await saved.getByText('总结模板 · 课堂提纲', { exact: true }).waitFor();
  const history = dsh.getByRole('combobox', { name: '已生成的网页总结', exact: true });
  await history.selectOption(await history.getByRole('option', { name: /默认模板/ }).getAttribute('value'));
  await saved.getByText('总结模板 · 默认模板', { exact: true }).waitFor();

  await panel.reload();
  const chromePicker = panel.getByRole('combobox', { name: '总结模板', exact: true });
  await chromePicker.selectOption(customId);
  await panel.getByRole('button', { name: '总结当前网页', exact: true }).click();
  await study.getByText('总结模板 · 课堂提纲', { exact: true }).waitFor();
  const chromeHistory = panel.getByRole('combobox', { name: '已生成的网页总结', exact: true });
  await chromeHistory.selectOption(
    await chromeHistory.getByRole('option', { name: /默认模板/ }).getAttribute('value'),
  );
  await study.getByText('总结模板 · 默认模板', { exact: true }).waitFor();
  await panel.reload();
  await panel.getByRole('tab', { name: '材料预览' }).click();
  await study.getByText('总结模板 · 默认模板', { exact: true }).waitFor();

  await dsh.getByRole('button', { name: '管理模板', exact: true }).click();
  await manager.getByRole('button', { name: '编辑模板' }).click();
  await manager.getByLabel('模板提示词').fill('用原文中的例子准备口头讲解。');
  await manager.getByRole('button', { name: '保存模板' }).click();
  await closeManager(manager);
  await dsh.getByRole('button', { name: '生成学习总结', exact: true }).click();
  await saved.getByText('总结模板 · 课堂提纲 · v2', { exact: true }).waitFor();
  await dsh.getByRole('button', { name: '管理模板', exact: true }).click();
  const editCommon = manager.getByRole('button', { name: '编辑共用提示词' });
  await editCommon.click();
  await manager.getByLabel('共用提示词', { exact: true }).fill('本次关闭后应当丢弃。');
  await manager.getByRole('button', { name: '关闭', exact: true }).click();
  assert.equal(await manager.getByLabel('管理中的模板').inputValue(), customId);
  assert(await editCommon.evaluate((element) => element === document.activeElement));
  await editCommon.click();
  assert.equal(await manager.getByLabel('共用提示词', { exact: true }).inputValue(), '');
  await dsh.keyboard.press('Escape');
  await manager.getByRole('heading', { name: '管理总结模板', exact: true }).waitFor();
  await editCommon.click();
  await manager.getByLabel('共用提示词', { exact: true }).fill(testCommonPrompt);
  await manager.getByRole('button', { name: '保存共用提示词' }).click();
  await editCommon.click();
  assert.equal(await manager.getByLabel('共用提示词', { exact: true }).inputValue(), testCommonPrompt);
  await dsh.keyboard.press('Escape');
  await closeManager(manager);
  await dsh.getByRole('button', { name: '生成学习总结', exact: true }).click();
  await saved.getByText('总结模板 · 课堂提纲 · v2 · 共用提示词 v1', { exact: true }).waitFor();
  await dsh.getByRole('button', { name: '管理模板', exact: true }).click();
  await manager.getByRole('button', { name: '删除模板' }).click();
  await manager.getByRole('button', { name: '确认删除' }).click();
  await closeManager(manager);
  assert.equal(await picker.inputValue(), 'default');
  await saved.getByText('总结模板 · 课堂提纲 · v2 · 共用提示词 v1', { exact: true }).waitFor();
  await panel.reload();
  await chromePicker.selectOption('recall');
  await panel.getByRole('button', { name: '总结当前网页', exact: true }).click();
  await study.getByText('总结模板 · 速记复习 · 共用提示词 v1', { exact: true }).waitFor();
  await dsh.getByRole('button', { name: '浏览器快捷笔记', exact: true }).click();
}
