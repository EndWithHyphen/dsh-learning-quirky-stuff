export function pageStudyResult(options) {
  const start = options.prompt.lastIndexOf('\n资料：') + '\n资料：'.length;
  const records = JSON.parse(options.prompt.slice(start, options.prompt.lastIndexOf('\n输出：')));
  const source = records.find((record) => record.text.includes('核对')) || records[0];
  const evidence = [{ sourceId: source.id, quote: source.text.slice(0, 48) }];
  const body = { text: '先尝试回忆，再核对资料，能发现遗漏。', evidence };
  const questionSchema = options.schema.properties.reviewQuestions;
  const kinds = questionSchema.items.properties.kind?.enum;
  let questions = [{ prompt: '回忆之后怎样发现遗漏？', answer: '对照原文核对遗漏。', evidence }];
  if (questionSchema.maxItems === 0) questions = [];
  else if (kinds)
    questions = [
      {
        kind: kinds[0],
        prompt: '读完一篇新文章，怎样练习回忆？',
        answer: '合上文章，复述后再核对。',
        evidence,
      },
      {
        kind: kinds.at(-1),
        prompt: '核对原文发现遗漏后，下一步怎么做？',
        answer: '补上遗漏的要点，再尝试回忆。',
        evidence,
      },
    ].slice(0, questionSchema.maxItems);
  return {
    model: { provider: 'fixture', id: 'fixture', name: '测试模型' },
    value: {
      overview: body,
      points: [{ title: '主动回忆', body, cue: '合上回忆，打开核对' }],
      reviewQuestions: questions,
    },
  };
}
