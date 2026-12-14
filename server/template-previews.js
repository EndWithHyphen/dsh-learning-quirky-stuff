import { randomUUID } from 'node:crypto';
import { buildSummaryPrompt, canvasStudyResult, validateCanvasInput } from '../model.js';
import { originalSummaryElements } from '../summary-sources.js';
import { STUDY_SCHEMA } from '../study-schema.js';
import { templateStudySchema } from '../shared/template-review.js';
import { materialContent } from './material-library.js';
import { composePageStudy } from './page-study.js';
import { publicUrl, requiredText } from './lib/values.js';
import { draftTemplatePrompt } from './template-prompt.js';

// A disconnected editor may never release its result. Expire abandoned previews in memory.
export class TemplatePreviews {
  constructor(context) {
    this.context = context;
    this.jobs = new Map();
  }
  register(router) {
    router.register('summaryTemplates.preview', (r) => this.start(r));
    router.register('summaryTemplates.draftPrompt', (r) => {
      const route = r.surface === 'web' ? this.context.route('preview', r.route) : r.route;
      return this.run(r.surface, '正在起草提示词', (work) =>
        draftTemplatePrompt(
          this.context.gateway,
          { requirements: r.requirements, draft: r.draft, route },
          work,
        ),
      );
    });
    router.register('summaryTemplates.previewStatus', ({ id }) => {
      const job = this.jobs.get(id);
      if (!job) throw new Error('本次试生成已结束，请再试一次');
      return job.state;
    });
    router.register('summaryTemplates.closePreview', ({ id }) => {
      this.close(id);
      return { closed: true };
    });
  }
  start(r) {
    const web = r.surface === 'web';
    const sources = web ? [r.materialId, r.url, r.text] : [r.boardId, r.text];
    if (sources.filter((value) => value != null).length !== 1) throw new Error('请选择一份试用材料');
    const template = this.context.config.draftTemplate(r.draft);
    return this.run(
      r.surface,
      '正在准备试用材料',
      (work, job) => (web ? this.webStudy(r, template, work, job) : this.canvasStudy(r, template, work)),
      r.boardId,
    );
  }
  run(surface, phase, generate, boardId) {
    const { config } = this.context;
    const web = surface === 'web';
    if (!web && surface !== 'canvas') throw new Error('请选择画布或网页模板');
    if (web) config.assert('preview');
    const id = randomUUID(),
      controller = new AbortController(),
      { signal } = controller;
    const state = { status: 'running', phase };
    const job = { state, controller, boardId, web };
    this.jobs.set(id, job);
    job.timer = setTimeout(() => this.close(id), 30 * 60 * 1000).unref();
    const work = {
      signal,
      assertActive() {
        signal.throwIfAborted();
        if (web) config.assert('preview');
      },
      progress(phase) {
        state.phase = phase;
      },
    };
    job.task = (async () => {
      try {
        const result = await generate(work, job);
        work.assertActive();
        Object.assign(state, { status: 'done', result });
      } catch (error) {
        Object.assign(state, { status: 'error', error: error.message || '生成失败，请重试' });
      }
    })();
    return { id };
  }
  close(id) {
    const job = this.jobs.get(id);
    if (!job) return;
    this.jobs.delete(id);
    clearTimeout(job.timer);
    job.controller.abort();
    return job.task;
  }
  async closeWhere(matches) {
    await Promise.all([...this.jobs].filter(([, job]) => matches(job)).map(([id]) => this.close(id)));
  }
  async webStudy(r, template, work, job) {
    const { materials, sources, web, route } = this.context;
    const selectedModel = route('preview', r.route);
    let material, records;
    if (r.materialId != null) {
      material = await materials.get(r.materialId);
      if (material.deletedAt) throw new Error('这份材料已删除');
      job.boardId = material.boardId;
      records = await sources.materialRecords(material.id);
    } else {
      if (r.url != null) {
        work.progress('正在读取文章正文');
        material = materialContent(await web.read(publicUrl(r.url), work.signal));
      } else {
        material = materialContent({ title: '试用文本', text: r.text });
      }
      records = material.blocks.map((b) => ({ id: b.id, title: material.title, text: b.text }));
    }
    work.assertActive();
    const { study, model } = await composePageStudy(
      this.context,
      material,
      records,
      selectedModel,
      work,
      template,
    );
    if (r.materialId && (await materials.get(r.materialId)).deletedAt) throw new Error('这份材料已删除');
    return { surface: 'web', study, model };
  }
  async canvasStudy(r, template, work) {
    const { store, config, gateway } = this.context;
    const sample = r.text != null;
    const board = sample
      ? {
          title: '试用文本',
          webNotes: { text: requiredText(r.text, '试用文本', 250000), version: 0 },
          summaries: [],
          scene: { elements: [], files: {} },
        }
      : await store.read(r.boardId);
    if (board.deletedAt) throw new Error('请先恢复笔记');
    if (!sample && board.revision !== r.revision) throw new Error('画布已更新，请重新试生成');
    const images = sample ? [] : (r.images ?? []),
      input = sample ? [] : (r.elements ?? []);
    validateCanvasInput(images, input);
    const scope = !sample && r.scope === 'selection' ? 'selection' : 'board';
    const elements = originalSummaryElements(input, board.summaries);
    if (!images.length && !elements.length && (scope === 'selection' || !board.webNotes?.text?.trim()))
      throw new Error('当前范围没有内容，可以换一段试用文本');
    const options = {
      scope,
      images,
      elements,
      instructions: r.instructions,
      infographics: config.enabled('infographics'),
    };
    const schema = templateStudySchema(STUDY_SCHEMA, 'questions', template.review);
    work.assertActive();
    work.progress('正在生成画布总结');
    const { text, model } = await gateway.text({
      route: r.route,
      prompt: buildSummaryPrompt(board, options, template, schema),
      schema,
      images,
      signal: work.signal,
      progress: work.progress,
      maxTokens: options.infographics ? 15000 : 8000,
    });
    work.assertActive();
    const { study, assets } = canvasStudyResult(
      text,
      template.review,
      board,
      options,
      config.enabled('infographics'),
    );
    return { surface: 'canvas', study, assets, model };
  }
}
