export const QUESTION_KINDS = { recall: '回忆', explain: '解释', apply: '应用' };
export const QUESTION_KIND_IDS = Object.keys(QUESTION_KINDS);
export const DEFAULT_REVIEW = { limit: null, kinds: QUESTION_KIND_IDS, prompt: '' };

// An absent policy keeps the original prompts and output schemas for existing templates and reports.
export function normalizeTemplateReview(value) {
  if (value == null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('复习题设置格式不正确');
  const { limit = null, kinds = QUESTION_KIND_IDS, prompt = '' } = value;
  if (limit !== null && (!Number.isInteger(limit) || limit < 0 || limit > 8))
    throw new Error('复习题量请选择自动或 0 至 8 题');
  if (limit === 0) return { limit: 0 };
  if (!Array.isArray(kinds) || !kinds.length || kinds.some((k) => !QUESTION_KIND_IDS.includes(k)))
    throw new Error('请至少选择一种有效的复习题型');
  if (typeof prompt !== 'string' || prompt.length > 2500) throw new Error('出题要求最多 2500 个字符');
  const allowed = QUESTION_KIND_IDS.filter((k) => kinds.includes(k));
  if (limit === null && allowed.length === QUESTION_KIND_IDS.length && !prompt.trim()) return null;
  return { limit, kinds: allowed, prompt: prompt.trim() ? prompt : '' };
}

export function reviewDirections(rule, field, defaultLimit) {
  if (rule.limit === 0) return '只生成总结。' + field + ' 输出空数组 []，各节专注于材料正文。';
  const limit = rule.limit ?? defaultLimit;
  const kinds = rule.kinds.map((id) => QUESTION_KINDS[id] + '（' + id + '）').join('、');
  return [
    '复习题按本模板的题量和题型生成。根据原文选择 1 至 ' +
      limit +
      ' 道值得复习的题，只使用' +
      kinds +
      '。每题的 kind 填写对应的英文值。',
    '每题集中检验一个要点，读者合上原文也能理解题干。给出可核对的参考答案。回忆题检查关键概念，解释题检查原因和联系，应用题要求在具体情境中运用材料里的知识。',
    rule.prompt && '本模板的出题要求\n' + rule.prompt,
  ]
    .filter(Boolean)
    .join('\n');
}

export function templateStudySchema(base, field, rule) {
  if (!rule) return base;
  const questions = base.properties[field];
  const items =
    rule.limit === 0
      ? questions.items
      : {
          ...questions.items,
          properties: { ...questions.items.properties, kind: { type: 'string', enum: rule.kinds } },
          required: [...new Set([...questions.items.required, 'kind'])],
        };
  return {
    ...base,
    properties: {
      ...base.properties,
      [field]: {
        ...questions,
        items,
        minItems: rule.limit === 0 ? 0 : 1,
        maxItems: rule.limit ?? questions.maxItems,
      },
    },
  };
}

export function templateQuestions(questions, rule, defaultLimit) {
  if (rule?.limit === 0) return [];
  if (!Array.isArray(questions)) return [];
  const valid = rule ? questions.filter((q) => rule.kinds.includes(q?.kind)) : questions;
  return valid.slice(0, rule?.limit ?? defaultLimit);
}
