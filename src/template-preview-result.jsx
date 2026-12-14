import React, { useEffect, useRef, useState } from 'react';
import StudyDiagram from './study-diagram.jsx';
import { QUESTION_KINDS } from '../shared/template-review.js';

function DraftFigure({ figure, assets }) {
  const [url, setUrl] = useState(''),
    [error, setError] = useState('');
  useEffect(() => {
    let active = true,
      objectUrl;
    (async () => {
      const { buildInfographicScene, infographicSvg } = await import('./infographic-render.js');
      const svg = await infographicSvg(
        await buildInfographicScene({ id: figure.id, summaryId: 'preview', figure, assets }),
      );
      if (active) {
        objectUrl = URL.createObjectURL(new Blob([svg.outerHTML], { type: 'image/svg+xml' }));
        setUrl(objectUrl);
      }
    })().catch((e) => {
      if (active) setError(e.message);
    });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [figure, assets]);
  return (
    <figure>
      <strong>{figure.title}</strong>
      {url && <img src={url} alt={figure.title} />}
      {error && <p role="alert">{error}</p>}
      <figcaption>{figure.caption}</figcaption>
    </figure>
  );
}

function Quotes({ sources }) {
  const quotes = [...new Set((sources || []).map((s) => s.quote).filter(Boolean))];
  if (!quotes.length) return null;
  return (
    <details className="sb-trial-quotes">
      <summary>原文依据</summary>
      {quotes.map((quote) => (
        <blockquote key={quote}>{quote}</blockquote>
      ))}
    </details>
  );
}

export default function TemplatePreviewResult({ result }) {
  const { study, model, assets } = result;
  const page = result.surface === 'web';
  const questions = page ? study.reviewQuestions : study.questions;
  const heading = useRef(null);
  useEffect(() => {
    heading.current.focus();
  }, []);
  return (
    <article className="sb-template-result" aria-label="试生成结果">
      <h3 ref={heading} tabIndex={-1}>
        {study.title}
      </h3>
      <p className="sb-muted">
        {model.name || model.id}
        {study.partial && ' · 本次覆盖部分材料'}
      </p>
      <p>{page ? study.overview.text : study.overview}</p>
      {page ? (
        <>
          <Quotes sources={study.overview.evidence} />
          {study.points.map((point, i) => (
            <section key={i}>
              <h4>{point.title}</h4>
              <p>{point.body.text}</p>
              <p>记忆提示 · {point.cue}</p>
              <Quotes sources={point.body.evidence} />
            </section>
          ))}
        </>
      ) : (
        <>
          {study.takeaways?.length > 0 && (
            <ul>
              {study.takeaways.map((text, i) => (
                <li key={i}>{text}</li>
              ))}
            </ul>
          )}
          {study.concepts.map((c) => (
            <section key={c.id}>
              <h4>{c.title}</h4>
              <p>{c.explanation}</p>
              {c.example && <p>{c.example}</p>}
            </section>
          ))}
          {study.sourceFigures?.map((f) => (
            <figure key={f.id}>
              <img src={assets[f.sourceId]?.dataURL} alt={f.title} />
              <figcaption>{f.caption}</figcaption>
            </figure>
          ))}
          {study.diagrams.map((d) => (
            <StudyDiagram key={d.id} diagram={d} />
          ))}
          {study.infographics?.map((f) => (
            <DraftFigure key={f.id} figure={f} assets={assets} />
          ))}
          {study.insights?.map((item) => (
            <section key={item.id}>
              <h4>{item.title}</h4>
              <p>{item.text}</p>
            </section>
          ))}
          {study.scopeNote && <p>{study.scopeNote}</p>}
        </>
      )}
      {questions.length > 0 && (
        <section aria-label="试生成复习题">
          <h4>复习题 · {questions.length}</h4>
          {questions.map((q, i) => (
            <div className="sb-trial-question" key={i}>
              <p>
                <strong>
                  {i + 1}. {q.prompt}
                </strong>
                {q.kind && <small> · {QUESTION_KINDS[q.kind]}题</small>}
              </p>
              {q.context && <p>{q.context}</p>}
              {q.tasks?.length > 0 && (
                <ul>
                  {q.tasks.map((task, j) => (
                    <li key={j}>{task}</li>
                  ))}
                </ul>
              )}
              <details>
                <summary>参考答案</summary>
                <p>{q.answer}</p>
                {q.checkpoints?.length > 0 && (
                  <ul>
                    {q.checkpoints.map((v, j) => (
                      <li key={j}>{v}</li>
                    ))}
                  </ul>
                )}
                <Quotes sources={q.evidence} />
              </details>
            </div>
          ))}
        </section>
      )}
    </article>
  );
}
