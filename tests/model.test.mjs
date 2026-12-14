import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LibraryStore } from '../core.js';
import { SummaryJobs, buildSummaryPrompt } from '../model.js';
import { FeatureConfig } from '../server/config.js';
import { SUMMARY_INSTRUCTIONS, summaryStrategy } from '../summary-prompt.js';
import { SUMMARY_OUTPUT_INSTRUCTIONS } from '../server/summary/prompts.js';
import { resolveSummaryTemplate, summaryTemplates } from '../shared/summary-templates.js';
import { modelForRoute } from '../shared/model-route.js';
import { AttachmentStore } from '@deepseek-ai/dsh-attachment';
import { studyFixture } from './fixture.mjs';
async function setup(failure = false) {
  const store = await new LibraryStore(await mkdtemp(join(tmpdir(), 'studyboard-ai-test-'))).init(),
    board = await store.create({ title: '测试白板' });
  const calls = [];
  const attachments = {
    admitPromptContent: AttachmentStore.prototype.admitPromptContent,
    saveImages: async (images) =>
      images.map((i) => {
        assert.equal(i.mediaType, 'image/png');
        assert.equal(Buffer.from(i.data).toString(), 'abc');
        return { id: 'fixture-image' };
      }),
  };
  const ctx = {
    attachments,
    llm: {
      listProviders: () => [{ id: 'test' }],
      listModels: async () => [
        { id: 'vision', inputModalities: ['text', 'image'] },
        { id: 'text', inputModalities: ['text'] },
      ],
      async *stream(r) {
        calls.push(r);
        yield { type: 'text-delta', text: JSON.stringify(studyFixture) };
        yield {
          type: 'finish',
          reason: failure
            ? { kind: 'error', failure: { code: 'AUTH', message: '测试认证失败' } }
            : { kind: 'stop' },
        };
      },
    },
  };
  const jobs = new SummaryJobs(ctx, store),
    request = {
      id: board.id,
      revision: 0,
      provider: 'test',
      model: 'vision',
      images: [{ mimeType: 'image/png', data: 'YWJj' }],
      elements: [],
      scope: 'board',
    };
  return { jobs, store, board, calls, request };
}
async function settle(jobs, id) {
  for (let n = 0; n < 100; n++) {
    const j = jobs.get(id);
    if (j.status !== 'running') return j;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('job did not settle');
}
test('起草模型的显示与调用采用同一选择规则，支持指定模型、配置别名和默认回退', () => {
  const unavailable = { provider: 'codex-local', id: 'old', configured: true, unavailable: '不可使用' };
  const host = { provider: 'dsh', id: 'text', name: '文字模型' };
  const configured = { provider: 'codex-local', id: 'custom', name: '本机模型', configured: true };
  const models = [host, configured];
  assert.equal(modelForRoute(models), configured);
  assert.equal(modelForRoute(models, { provider: 'dsh', model: 'text' }), host);
  assert.equal(modelForRoute(models, { provider: 'codex-local', model: 'default' }), configured);
  assert.equal(modelForRoute([unavailable, host]), host);
  assert.equal(modelForRoute(models, { provider: 'dsh', model: 'missing' }), undefined);
});

test('默认总结沿用原提示词，模板替换整理方式并保留公共格式和本次学习目标', async () => {
  const { board, request } = await setup();
  const options = { ...request, instructions: '留意实验的适用条件' };
  const standard = buildSummaryPrompt(board, options);
  assert.equal(standard, buildSummaryPrompt(board, { ...options, templateId: 'default' }));
  assert.equal(standard, buildSummaryPrompt(board, { ...options, templateId: null }));
  assert(standard.startsWith(SUMMARY_INSTRUCTIONS + '\n\n'));
  const recall = buildSummaryPrompt(board, { ...options, templateId: 'recall' });
  const explain = buildSummaryPrompt(board, { ...options, templateId: 'explain' });
  assert(recall.includes(resolveSummaryTemplate('recall').prompt));
  assert(explain.includes(resolveSummaryTemplate('explain').prompt));
  for (const value of [recall, explain]) {
    assert(!value.startsWith(SUMMARY_INSTRUCTIONS));
    assert(value.includes(options.instructions) && value.includes(SUMMARY_OUTPUT_INSTRUCTIONS));
  }
  assert.throws(() => buildSummaryPrompt(board, { ...options, templateId: 'missing' }), /不存在/);
});

test('自定义模板按版本保存，编辑或删除模板不改变在途任务、旧总结和后续主题拓展的提示词', async () => {
  const { jobs, store, request, calls } = await setup();
  const config = await new FeatureConfig(store.root).init();
  jobs.resolveTemplate = (id) => config.summaryTemplate(id);
  const first = { id: 'my-template', name: '我的讲义', prompt: '先解释假设，再列出原文依据。', revision: 0 };
  const put = (change) => config.update({ summaryTemplate: change });
  await put(first);
  await put(first);
  await assert.rejects(put({ ...first, id: 'default' }), /内置/);
  const started = await jobs.start({ ...request, templateId: first.id });
  const edits = await Promise.allSettled(
    ['按时间顺序解释。', '用实例检验假设。'].map((prompt) => put({ ...first, prompt, revision: 1 })),
  );
  assert.equal(edits.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await new FeatureConfig(store.root).init()).summaryTemplate(first.id).revision, 2);
  const stored = (await settle(jobs, started.id)).summary;
  assert.deepEqual(stored.template, { ...first, revision: 1 });
  assert(calls[0].messages[0].content[0].text.includes(first.prompt));
  const audit = JSON.parse(await readFile(join(store.root, 'summary-inputs', started.id + '.json'), 'utf8'));
  assert.deepEqual(audit.template, stored.template);
  await put({ id: first.id, revision: 2, remove: true });
  await assert.rejects(jobs.start({ ...request, templateId: first.id }), /不存在/);
  const followup = await jobs.start({
    ...request,
    mode: 'expand',
    parentSummaryId: stored.id,
    conceptId: stored.study.concepts[0].id,
  });
  assert.deepEqual((await settle(jobs, followup.id)).summary.template, stored.template);
  assert(calls.at(-1).messages[0].content[0].text.includes(first.prompt));
});
test('内置模板按原编号编辑，改名或改题量保留默认的两种提示词，已生成的总结保留原版本', async () => {
  const { jobs, store, request, calls } = await setup();
  const config = await new FeatureConfig(store.root).init();
  jobs.resolveTemplate = (id) => config.summaryTemplate(id);
  const put = (change) => config.update({ summaryTemplate: change });
  const factory = config.summaryTemplate('default');
  await put({ id: 'notes', name: '我的模板', prompt: '概括要点。', revision: 0 });
  await put(factory);
  assert.deepEqual(
    config.get().summaryTemplates.map((t) => t.id),
    ['notes'],
  );
  await put({ ...factory, name: '我的默认模板', review: { limit: 0 } });
  const renamed = config.summaryTemplate('default');
  assert.equal(renamed.revision, 2);
  assert.equal(renamed.prompt, '');
  assert.deepEqual(renamed.review, { limit: 0 });
  const preview = config.draftTemplate({ id: 'default', prompt: '', review: renamed.review });
  for (const surface of ['web', 'canvas']) {
    assert.equal(summaryStrategy(renamed, surface), summaryStrategy(factory, surface));
    assert.equal(summaryStrategy(preview, surface), summaryStrategy(renamed, surface));
  }
  assert.notEqual(summaryStrategy(renamed, 'web'), summaryStrategy(renamed, 'canvas'));
  const earlier = await jobs.start({ ...request, templateId: 'default' });
  const edit = { ...renamed, prompt: '按实例、机制和适用条件整理。' };
  await put(edit);
  await put(edit);
  const prior = (await settle(jobs, earlier.id)).summary;
  assert.deepEqual(prior.template, renamed);
  const reloaded = await new FeatureConfig(store.root).init();
  assert.deepEqual(reloaded.summaryTemplate('default'), { ...edit, revision: 3 });
  const list = summaryTemplates(reloaded.get().summaryTemplates);
  assert.deepEqual(
    list.map((t) => t.id),
    ['default', 'recall', 'explain', 'notes'],
  );
  assert.equal(list[0].name, '我的默认模板');
  assert.deepEqual(resolveSummaryTemplate('default'), factory);
  await assert.rejects(put({ ...renamed, prompt: '来自旧窗口的修改。' }), /其他窗口/);
  await assert.rejects(put({ ...config.summaryTemplate('recall'), name: '我的默认模板' }), /同名/);
  await assert.rejects(put({ id: 'default', revision: 3, remove: true }), /内置/);
  await assert.rejects(put({ ...config.summaryTemplate('recall'), prompt: '' }), /提示词/);
  const next = await jobs.start(request);
  assert.equal((await settle(jobs, next.id)).summary.template.revision, 3);
  assert(calls.at(-1).messages[0].content[0].text.includes(edit.prompt));
  assert.deepEqual((await store.read(request.id)).summaries.find((s) => s.id === prior.id).template, renamed);
});

test('总结实际传递图像及文字，并保存来源版本与结果', async () => {
  const { jobs, store, board, calls, request } = await setup();
  const j = await jobs.start(request);
  const done = await settle(jobs, j.id);
  assert.equal(done.status, 'done');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].messages[0].content[1].type, 'image');
  assert.equal((await store.read(board.id)).summaries[0].sourceRevision, 0);
});

test('模板单独修改出题设置会生成新版，画布按所选题型和上限存题，也支持只生成总结', async () => {
  const { jobs, store, request, calls } = await setup();
  const config = await new FeatureConfig(store.root).init();
  jobs.resolveTemplate = (id) => config.summaryTemplate(id);
  const template = { id: 'practice', revision: 0, name: '按案例学习', prompt: '按案例整理知识。' };
  const save = (changes) => config.update({ summaryTemplate: { ...template, ...changes } });
  const generate = async () => {
    const job = await jobs.start({ ...request, templateId: template.id });
    const done = await settle(jobs, job.id);
    assert.equal(done.status, 'done', done.error);
    return done.summary;
  };
  await assert.rejects(save({ review: { kinds: [] } }), /题型/);
  await assert.rejects(save({ review: { limit: 9 } }), /题量/);
  const rule = { limit: 1, kinds: ['apply'], prompt: '用 $& 表示替换文本，考查使用条件。' };
  await save({ review: rule });
  const quiz = studyFixture.questions[0];
  jobs.ctx.llm.stream = async function* (r) {
    calls.push(r);
    yield {
      type: 'text-delta',
      text: JSON.stringify({
        ...studyFixture,
        questions: [
          quiz,
          { ...quiz, kind: 'apply', prompt: '什么时候适用？' },
          { ...quiz, kind: 'apply', prompt: '再举一个例子？' },
        ],
      }),
    };
    yield { type: 'finish', reason: { kind: 'stop' } };
  };
  const first = await generate();
  assert.deepEqual(
    first.study.questions.map((q) => [q.kind, q.prompt]),
    [['apply', '什么时候适用？']],
  );
  const prompt = calls[0].messages[0].content[0].text;
  assert(prompt.includes(rule.prompt) && !prompt.includes('根据核心内容生成 1～8 题'));
  assert.deepEqual(
    JSON.parse(prompt.split('输出 JSON Schema：\n')[1].split('\n\n【')[0]).properties.questions.items
      .properties.kind.enum,
    ['apply'],
  );
  await save({ revision: 1, prompt: '改按时间顺序写案例。' });
  assert.deepEqual(config.summaryTemplate(template.id).review, rule);
  await assert.rejects(save({ revision: 1, review: { limit: 0 } }), /其他窗口/);
  await save({ revision: 2, review: { limit: 0 } });
  const textOnly = await generate();
  assert.deepEqual(textOnly.study.questions, []);
  assert.deepEqual(textOnly.template.review, { limit: 0 });
  const input = JSON.parse(
    await readFile(join(store.root, 'summary-inputs', textOnly.inputId + '.json'), 'utf8'),
  );
  assert.equal(input.includeReview, false);
  assert(input.content[0].text.includes('questions 输出空数组'));
  await save({ revision: 3, review: null });
  assert.equal(config.summaryTemplate(template.id).review, undefined);
  assert.deepEqual(
    (await store.read(request.id)).summaries.find((s) => s.id === first.id).template.review,
    rule,
  );
});

test('共用提示词一次配置后同时作用于默认和自定义模板，清空后恢复原提示词', async () => {
  const { jobs, board, store, request, calls } = await setup();
  const config = await new FeatureConfig(store.root).init();
  jobs.resolveTemplate = (id) => config.summaryTemplate(id);
  const common = '关键术语第一次出现时附上英文名称。';
  await config.update({
    summaryTemplate: { id: 'cases', name: '案例', prompt: '从实例归纳规律。', revision: 0 },
  });
  await config.update({ summaryTemplateCommon: { prompt: common, revision: 0 } });
  await assert.rejects(
    config.update({ summaryTemplateCommon: { prompt: '覆盖别人的改动', revision: 0 } }),
    /其他窗口/,
  );
  for (const templateId of ['default', 'cases']) {
    const job = await jobs.start({ ...request, templateId });
    const saved = (await settle(jobs, job.id)).summary;
    assert.deepEqual(saved.template.common, { prompt: common, revision: 1 });
    assert.equal(calls.at(-1).messages[0].content[0].text.split(common).length, 2);
  }
  await config.update({ summaryTemplateCommon: { prompt: '', revision: 1 } });
  const restored = await new FeatureConfig(store.root).init();
  assert.equal(
    buildSummaryPrompt(board, request, restored.summaryTemplate('default')),
    buildSummaryPrompt(board, request),
  );
});
test('模型失败保留错误信息，不能保存成成功总结', async () => {
  const { jobs, store, board, request } = await setup(true);
  const j = await jobs.start(request),
    done = await settle(jobs, j.id);
  assert.equal(done.status, 'error');
  assert.match(done.error, /认证/);
  assert.equal((await store.read(board.id)).summaries.length, 0);
});
test('文本模型和过期白板版本在发出模型请求前被拒绝', async () => {
  const { jobs, calls, request } = await setup();
  await assert.rejects(jobs.start({ ...request, model: 'text' }), /图片/);
  await assert.rejects(jobs.start({ ...request, revision: 99 }), /更新/);
  assert.equal(calls.length, 0);
});

test('总结允许等待半小时；超时原因与耗时落盘，重开面板仍能查询任务', async () => {
  const { jobs, store, board, request } = await setup();
  assert.equal(jobs.timeoutMs, 30 * 60 * 1000);
  jobs.timeoutMs = 30;
  jobs.ctx.llm.stream = async function* (r) {
    await new Promise((resolve, reject) => {
      if (r.signal.aborted) reject(new Error('AbortError'));
      else r.signal.addEventListener('abort', () => reject(new Error('AbortError')), { once: true });
    });
  };
  const j = await jobs.start(request);
  await jobs.jobs.get(j.id).task;
  const done = jobs.latest(board.id);
  assert.equal(done.status, 'error');
  assert.equal(done.stopReason, 'SUMMARY_TIMEOUT');
  assert.match(done.error, /30 分钟/);
  const saved = JSON.parse(await readFile(join(store.root, 'summary-inputs', j.id + '.json'), 'utf8'));
  assert.equal(saved.status, 'error');
  assert.equal(saved.stopReason, 'SUMMARY_TIMEOUT');
  assert.ok(saved.finishedAt);
  // Millisecond wall-clock rounding can report 29 ms for a 30 ms Node timer.
  assert.equal(saved.elapsedMs, Date.parse(saved.finishedAt) - Date.parse(saved.createdAt));
  assert.ok(saved.elapsedMs >= jobs.timeoutMs - 2);
  assert.equal((await store.read(board.id)).summaries.length, 0);
});

test('每次总结自动保留复习题，旧客户端关闭选项也不生效，超过 8 题时限制数量', async () => {
  const { jobs, store, request, calls } = await setup();
  let j = await jobs.start(request);
  await jobs.jobs.get(j.id).task;
  assert.equal(jobs.get(j.id).summary.study.questions.length, 1);
  const record = JSON.parse(await readFile(join(store.root, 'summary-inputs', j.id + '.json'), 'utf8'));
  assert.equal(record.includeReview, true);
  assert.match(calls[0].messages[0].content[0].text, /生成 1～8 道复习题/);
  const study = {
    ...studyFixture,
    questions: Array.from({ length: 12 }, (_, i) => ({
      ...studyFixture.questions[0],
      id: 'q' + i,
      prompt: '核心问题 ' + i,
    })),
  };
  jobs.ctx.llm.stream = async function* () {
    yield { type: 'text-delta', text: JSON.stringify(study) };
    yield { type: 'finish', reason: { kind: 'stop' } };
  };
  j = await jobs.start({ ...request, includeReview: false });
  await jobs.jobs.get(j.id).task;
  assert.equal(jobs.get(j.id).summary.study.questions.length, 8);
});
test('模型漏掉有效复习题时明确报错，不保存缺题的成功结果', async () => {
  const { jobs, store, board, request } = await setup();
  jobs.ctx.llm.stream = async function* () {
    yield { type: 'text-delta', text: JSON.stringify({ ...studyFixture, questions: [] }) };
    yield { type: 'finish', reason: { kind: 'stop' } };
  };
  const j = await jobs.start(request);
  await jobs.jobs.get(j.id).task;
  assert.equal(jobs.get(j.id).status, 'error');
  assert.match(jobs.get(j.id).error, /未生成有效的核心复习题/);
  assert.equal((await store.read(board.id)).summaries.length, 0);
});
