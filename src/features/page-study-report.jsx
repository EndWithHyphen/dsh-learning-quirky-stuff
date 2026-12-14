import React, { useState } from 'react';
import { Action, Claim, ErrorNotice, Evidence, ReportStatus } from './shared.jsx';
import { templateLabel } from '../../shared/summary-templates.js';
import { QUESTION_KINDS } from '../../shared/template-review.js';
import {
  singleReviewLabel,
  groupReviewLabel,
  enrollmentNotice,
} from '../../chrome-extension/study-review.js';

export default function PageStudyReport({ report, enroll }) {
  const [busy, setBusy] = useState(false),
    [submittedStates, setSubmittedStates] = useState(null),
    [notice, setNotice] = useState(''),
    [error, setError] = useState('');
  const study = report.value;
  if (!study) return <p className="sb-notice">这份网页学习总结的来源已不可用。</p>;
  const questions = study.reviewQuestions;
  const states = submittedStates ?? report.questionStates ?? [];
  async function addToReview(index) {
    setBusy(true);
    setError('');
    try {
      const result = await enroll(index);
      setSubmittedStates(result.questionStates || []);
      setNotice(enrollmentNotice(result));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="sb-module-report sb-page-study" aria-label="网页学习总结">
      <h2>网页学习总结</h2>
      <p className="sb-muted">总结模板 · {templateLabel(report.template)}</p>
      <ReportStatus report={report} />
      {study.partial && <p className="sb-muted">本次总结仅覆盖已读取的部分正文或字幕。</p>}
      <Claim value={study.overview} />
      <h3>要点与记忆提示</h3>
      {study.points.map((point, i) => (
        <article key={i}>
          <h4>{point.title}</h4>
          <Claim value={point.body} />
          <p className="sb-page-study-cue">记忆提示 · {point.cue}</p>
        </article>
      ))}
      {questions.length > 0 && (
        <>
          <h3>回忆自测</h3>
          {questions.map((q, i) => (
            <details key={i}>
              <summary>{q.prompt}</summary>
              {q.kind && <small>{QUESTION_KINDS[q.kind]}题</small>}
              <p>{q.answer}</p>
              <Evidence sources={q.evidence} />
              {questions.length > 1 && report.questionStates && (
                <Action disabled={busy || !!states[i] || report.stale} onClick={() => addToReview(i)}>
                  {singleReviewLabel(states[i])}
                </Action>
              )}
            </details>
          ))}
          <Action
            disabled={busy || questions.every((_, i) => states[i]) || report.stale}
            onClick={() => addToReview()}
          >
            {groupReviewLabel(questions.length, states)}
          </Action>
          {notice && <p role="status">{notice}</p>}
          <ErrorNotice error={error} />
        </>
      )}
    </section>
  );
}
