import { array, object, requiredText, string } from './lib/values.js';
import { DEFAULT_REVIEW, QUESTION_KIND_IDS, normalizeTemplateReview } from '../shared/template-review.js';
import { MAX_TEMPLATE_REQUIREMENTS } from '../shared/summary-templates.js';

export const TEMPLATE_PROMPT_SCHEMA = object({
  prompt: string,
  review: object({
    limit: { type: 'string', enum: ['keep', 'auto', ...Array.from({ length: 9 }, (_, i) => String(i))] },
    kinds: { ...array({ type: 'string', enum: QUESTION_KIND_IDS }), maxItems: QUESTION_KIND_IDS.length },
    replacePrompt: { type: 'boolean' },
    prompt: string,
  }),
});

export async function draftTemplatePrompt(gateway, { requirements, draft, route }, work) {
  const request = requiredText(requirements, '模板要求', MAX_TEMPLATE_REQUIREMENTS);
  const previous = draft?.prompt ?? '';
  if (typeof previous !== 'string' || previous.length > 12000)
    throw new Error('现有模板提示词最多 12000 个字符');
  const current = { ...DEFAULT_REVIEW, ...normalizeTemplateReview(draft?.review) };
  const prompt = [
    '你正在为学习画板起草可反复使用的总结提示词。把用户的学习目标、读者、侧重点和表达要求整理成可以直接交给总结模型执行的指令。默认用中文，遵循用户指定的语言。用户给出草稿时，结合本次要求修订，保留仍适用的内容。',
    'prompt 写如何依据给定材料选择、组织和解释知识，具体到读者能用什么方式检验理解。模板应能套用于下一份同类材料。系统会提供实际材料、共用提示词、引用规范和输出结构。直接给出提示词正文，省去前言、占位符、JSON 字段说明和代码围栏。',
    '把用户明确提出的题量、题型和出题要求放入 review。limit 使用字符串。keep 沿用现有设置，auto 表示按材料决定，0 表示只生成总结，1 至 8 表示题量上限。kinds 用 recall（回忆）、explain（解释）、apply（应用），空数组表示沿用。已有模板关闭出题时，用户要求出题则重新指定题量或 auto。',
    '用户明确修改出题方式时，把 replacePrompt 设为 true，并在 review.prompt 中写出修订后的完整出题指令。用户明确要求清空时返回空字符串。用户未提及的设置分别用 keep、空数组和 false 保留。要求中的例子用于理解意图，本次任务只输出模板。',
    '下方是用户的要求与现有草稿。\n' +
      JSON.stringify({ requirements: request, currentPrompt: previous, currentReview: current }),
    '请按下方 JSON Schema 返回一个对象。\n' + JSON.stringify(TEMPLATE_PROMPT_SCHEMA),
  ].join('\n');
  const { value } = await gateway.json({
    route,
    prompt,
    schema: TEMPLATE_PROMPT_SCHEMA,
    signal: work.signal,
    progress: work.progress,
    maxTokens: 4000,
  });
  work.assertActive();
  const { limit, kinds, replacePrompt } = value.review;
  return {
    prompt: requiredText(value.prompt, '模型起草的模板提示词', 12000),
    review: normalizeTemplateReview({
      limit: limit === 'keep' ? current.limit : limit === 'auto' ? null : Number(limit),
      kinds: kinds.length ? kinds : current.kinds,
      prompt: replacePrompt ? value.review.prompt : current.prompt,
    }),
  };
}
