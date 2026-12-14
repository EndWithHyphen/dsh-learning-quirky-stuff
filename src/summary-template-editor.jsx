import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { summaryStrategy } from '../summary-prompt.js';
import {
  DEFAULT_SUMMARY_TEMPLATE,
  MAX_TEMPLATE_REQUIREMENTS,
  SUMMARY_PRESETS,
} from '../shared/summary-templates.js';
import { DEFAULT_REVIEW, QUESTION_KINDS, normalizeTemplateReview } from '../shared/template-review.js';
import css from './summary-template-editor.css';
import TemplatePreviewResult from './template-preview-result.jsx';

const exampleText =
  '读完一段材料后，先合上原文，试着用自己的话复述要点，再核对资料并补上遗漏。这叫主动回忆。\n\n间隔复习把多次回忆安排在不同时间。能独立答出的内容可以延长间隔，容易混淆的内容可以较早再练。';

function newTemplate(source) {
  return {
    id: crypto.randomUUID(),
    revision: 0,
    name: source ? source.name.slice(0, 77) + ' 副本' : '',
    prompt: source?.prompt || '',
    review: source?.review ? structuredClone(source.review) : null,
    readOnly: false,
  };
}

function openForm(page, template, surface, common) {
  if (page === 'manage') return null;
  if (page === 'new') return newTemplate();
  if (page === 'common') return { ...(common ?? { prompt: '', revision: 0 }), common: true };
  const prompt = summaryStrategy(template, surface);
  if (page === 'copy') return newTemplate({ ...template, prompt });
  return {
    ...template,
    prompt,
    readOnly: page === 'delete',
    ...(template.id === DEFAULT_SUMMARY_TEMPLATE.id && template.prompt === ''
      ? { inheritedPrompt: prompt }
      : {}),
  };
}

// The shipped default has a different strategy for canvas and web. Preserve that choice on a rename or review-only edit.
function templateInput(form, input) {
  return form.inheritedPrompt !== undefined && input.prompt === form.inheritedPrompt
    ? { ...input, id: form.id, prompt: '' }
    : input;
}

export default function SummaryTemplateEditor({
  template,
  templates,
  createNew,
  onSelect,
  onClose,
  ...props
}) {
  const [page, setPage] = useState(createNew ? 'new' : 'manage');
  const [managedId, setManagedId] = useState(template?.id ?? DEFAULT_SUMMARY_TEMPLATE.id);
  const [saving, setSaving] = useState(false);
  const dialog = useRef(null),
    opener = useRef(null);
  const managed = templates.find((item) => item.id === managedId) ?? templates[0];
  useLayoutEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  useLayoutEffect(() => {
    const element = dialog.current;
    element.scrollTop = 0;
    if (page === 'manage' && opener.current) {
      const button = element.querySelector('[data-template-action="' + opener.current + '"]');
      (button || element.querySelector('select'))?.focus({ preventScroll: true });
    }
  }, [page]);
  function navigate(next) {
    opener.current = next;
    setPage(next);
  }
  function closePage() {
    if (saving) return;
    if (createNew || page === 'manage') onClose();
    else setPage('manage');
  }
  function complete(id) {
    if (page === 'delete') {
      if (template?.id === id) onSelect(DEFAULT_SUMMARY_TEMPLATE.id);
      setManagedId(DEFAULT_SUMMARY_TEMPLATE.id);
    } else if (page !== 'common') {
      setManagedId(id);
      onSelect(id);
    }
    if (createNew) onClose();
    else setPage('manage');
  }
  const editPage = ['new', 'copy', 'edit'].includes(page);
  return (
    <>
      <style>{css}</style>
      <dialog
        className={'sb-template-dialog' + (editPage ? ' sb-template-dialog-edit' : '')}
        ref={dialog}
        aria-label="管理总结模板"
        onCancel={(e) => {
          e.preventDefault();
          closePage();
        }}
      >
        <TemplatePage
          key={page}
          {...props}
          page={page}
          template={managed}
          templates={templates}
          onManageSelect={setManagedId}
          returnsToManager={!createNew && page !== 'manage'}
          saving={saving}
          setSaving={setSaving}
          navigate={navigate}
          onClose={closePage}
          onComplete={complete}
        />
      </dialog>
    </>
  );
}

function TemplatePage({
  template,
  templates,
  surface,
  common,
  page,
  navigate,
  onManageSelect,
  returnsToManager,
  saving,
  setSaving,
  currentSource,
  modelName,
  draftPrompt,
  preview,
  update,
  onComplete,
  onClose,
}) {
  const [form, setDraft] = useState(() => openForm(page, template, surface, common));
  const draft = form ?? { ...template, prompt: summaryStrategy(template, surface), readOnly: true };
  const [error, setError] = useState('');
  const requirementId = useId();
  const promptLabelId = useId();
  const managedLabelId = useId();
  const requirementInput = useRef(null);
  const nameInput = useRef(null);
  const promptInput = useRef(null);
  const generation = useRef(null);
  const [requirements, setRequirements] = useState(''),
    [appliedRequirements, setAppliedRequirements] = useState('');
  const [beforeDraft, setBeforeDraft] = useState(null);
  const [source, setSource] = useState(currentSource ? 'current' : 'text'),
    [sample, setSample] = useState(exampleText);
  const [phase, setPhase] = useState(''),
    [result, setResult] = useState(null);
  const review = { ...DEFAULT_REVIEW, ...draft.review };
  const editing = !draft.readOnly && !draft.common;
  const locked = saving || !!phase;
  const validRules = review.limit === 0 || review.kinds.length > 0;
  const instructions = requirements.trim();
  const pendingRequirements = !!instructions && instructions !== appliedRequirements;
  const draftBeforeTrial = !draft.prompt?.trim() || pendingRequirements;
  const hasSample = (source === 'current' && !!currentSource) || !!sample.trim();
  useEffect(() => () => generation.current?.abort(), []);
  useEffect(() => {
    if (editing) requirementInput.current?.focus();
    if (page === 'common') promptInput.current?.focus();
  }, [editing, page]);
  function changeReview(patch) {
    setBeforeDraft(null);
    setDraft({ ...draft, review: { ...review, ...patch } });
  }
  function stopGeneration() {
    generation.current?.abort();
    generation.current = null;
    setPhase('');
  }
  async function generate(mode) {
    if (generation.current) return;
    const controller = new AbortController();
    generation.current = controller;
    const { signal } = controller;
    const progress = (message) => {
      if (!signal.aborted) setPhase(message);
    };
    setError('');
    progress(mode === 'trial' ? '正在准备试用材料' : '正在起草提示词');
    try {
      let candidate = { prompt: draft.prompt, review: normalizeTemplateReview(review) };
      if (mode !== 'trial') {
        candidate = await draftPrompt(instructions, candidate, signal, progress);
        signal.throwIfAborted();
        setBeforeDraft(
          draft.prompt.trim()
            ? { prompt: draft.prompt, review: draft.review, requirements: instructions }
            : null,
        );
        setDraft({ ...draft, prompt: candidate.prompt, review: candidate.review });
        setAppliedRequirements(instructions);
      }
      if (mode === 'prompt') {
        requestAnimationFrame(() => promptInput.current?.focus());
      } else {
        progress('正在准备试用材料');
        const value = await preview(
          templateInput(draft, candidate),
          source === 'current' && currentSource ? undefined : sample,
          signal,
          progress,
        );
        if (!signal.aborted) setResult(value);
      }
    } catch (e) {
      if (!signal.aborted) setError(e.message || '生成失败，可以重试');
    } finally {
      if (generation.current === controller) {
        generation.current = null;
        setPhase('');
      }
    }
  }
  async function save(remove = false) {
    if (!remove && !draft.common && !draft.name.trim()) {
      setError('请给这套模板起个名字');
      nameInput.current?.focus();
      return;
    }
    setSaving(true);
    setError('');
    try {
      const { id, revision, name, prompt } = draft;
      if (draft.common) await update({ summaryTemplateCommon: { revision, prompt } });
      else if (remove) await update({ summaryTemplate: { id, revision, remove: true } });
      else
        await update({
          summaryTemplate: {
            id,
            revision,
            name,
            ...templateInput(draft, { prompt, review: normalizeTemplateReview(review) }),
          },
        });
      onComplete(id);
    } catch (e) {
      setError(e.message || '模板未保存');
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <header>
        <h3>
          {result
            ? '试生成结果'
            : draft.common
              ? '编辑共用提示词'
              : draft.readOnly
                ? '管理总结模板'
                : draft.revision
                  ? '编辑模板'
                  : '新建模板'}
        </h3>
        <button
          type="button"
          className="sb-button"
          title={returnsToManager ? '返回管理模板' : undefined}
          disabled={saving}
          onClick={onClose}
        >
          关闭
        </button>
      </header>
      {editing && !result && (
        <section className="sb-template-requirements">
          <div className="sb-template-requirements-head">
            <label htmlFor={requirementId}>模板要求</label>
            <div>
              <small className="sb-muted" id={requirementId + '-model'}>
                起草模型 · {modelName}
              </small>
              <button
                type="button"
                className="sb-button"
                disabled={locked || !instructions || !validRules}
                aria-describedby={requirementId + '-model'}
                onClick={() => generate('prompt')}
              >
                生成提示词
              </button>
              {beforeDraft && (
                <button
                  type="button"
                  className="sb-button"
                  disabled={locked}
                  onClick={() => {
                    setDraft({ ...draft, prompt: beforeDraft.prompt, review: beforeDraft.review });
                    setAppliedRequirements(beforeDraft.requirements);
                    setBeforeDraft(null);
                    setError('');
                  }}
                >
                  撤销起草
                </button>
              )}
            </div>
          </div>
          <textarea
            id={requirementId}
            ref={requirementInput}
            rows={3}
            maxLength={MAX_TEMPLATE_REQUIREMENTS}
            value={requirements}
            disabled={locked}
            placeholder="例如，读政策文章时帮我梳理目标、措施和适用条件，再用两个新情境考我。"
            onChange={(e) => setRequirements(e.target.value)}
          />
        </section>
      )}
      {page === 'manage' ? (
        <div className="sb-template-manage-selection">
          <label>
            <span id={managedLabelId}>管理中的模板</span>
            <select
              aria-labelledby={managedLabelId}
              value={template.id}
              onChange={(e) => onManageSelect(e.target.value)}
            >
              {templates.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="sb-button sb-primary"
            data-template-action="edit"
            onClick={() => navigate('edit')}
          >
            编辑模板
          </button>
        </div>
      ) : (
        !draft.common && (
          <label>
            模板名称
            <input
              ref={nameInput}
              value={draft.name}
              maxLength={80}
              placeholder={editing ? '试用后也可命名' : undefined}
              readOnly={draft.readOnly}
              disabled={locked}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </label>
        )
      )}
      {result ? (
        <>
          <details className="sb-template-used-prompt">
            <summary>查看本次提示词</summary>
            <p>{draft.prompt}</p>
          </details>
          <TemplatePreviewResult result={result} />
        </>
      ) : (
        <>
          <label>
            <span id={promptLabelId}>{draft.common ? '共用提示词' : '模板提示词'}</span>
            <textarea
              aria-labelledby={promptLabelId}
              ref={promptInput}
              className={editing ? 'sb-draft-prompt' : undefined}
              rows={draft.readOnly || draft.common ? 8 : 5}
              placeholder={
                draft.common
                  ? '例如，首次出现关键术语时附上英文名称。'
                  : '例如，按主张、证据和适用条件整理这篇材料。'
              }
              value={draft.prompt}
              maxLength={12000}
              readOnly={draft.readOnly}
              disabled={locked}
              onChange={(e) => {
                setBeforeDraft(null);
                setAppliedRequirements(instructions);
                setDraft({ ...draft, prompt: e.target.value });
              }}
            />
          </label>
          {!draft.common && (
            <fieldset className="sb-template-review">
              <legend>复习题</legend>
              {draft.readOnly ? (
                <p>
                  {review.limit === 0
                    ? '只生成总结'
                    : [
                        review.limit == null ? '题量按材料决定' : '最多 ' + review.limit + ' 题',
                        review.kinds.map((k) => QUESTION_KINDS[k]).join('、'),
                        review.prompt,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                </p>
              ) : (
                <>
                  <label>
                    复习题量
                    <select
                      disabled={locked}
                      value={review.limit ?? 'auto'}
                      onChange={(e) =>
                        changeReview({ limit: e.target.value === 'auto' ? null : Number(e.target.value) })
                      }
                    >
                      <option value="auto">按材料决定</option>
                      <option value="0">只生成总结</option>
                      {Array.from({ length: 8 }, (_, i) => (
                        <option key={i + 1} value={i + 1}>
                          最多 {i + 1} 题
                        </option>
                      ))}
                    </select>
                  </label>
                  {review.limit !== 0 && (
                    <>
                      <div className="sb-review-types" role="group" aria-label="允许的题型">
                        {Object.entries(QUESTION_KINDS).map(([id, label]) => (
                          <label key={id}>
                            <input
                              type="checkbox"
                              disabled={locked}
                              checked={review.kinds.includes(id)}
                              onChange={(e) =>
                                changeReview({
                                  kinds: e.target.checked
                                    ? [...review.kinds, id]
                                    : review.kinds.filter((k) => k !== id),
                                })
                              }
                            />
                            {label}题
                          </label>
                        ))}
                      </div>
                      {!validRules && <small>请至少选择一种题型。</small>}
                      <label>
                        出题要求（选填）
                        <textarea
                          rows={2}
                          maxLength={2500}
                          disabled={locked}
                          placeholder="例如，让我用一个新情境解释原文的适用条件。"
                          value={review.prompt}
                          onChange={(e) => changeReview({ prompt: e.target.value })}
                        />
                      </label>
                    </>
                  )}
                </>
              )}
            </fieldset>
          )}
          {editing && (
            <div className="sb-template-sample">
              {currentSource && (
                <label>
                  试用材料
                  <select value={source} disabled={locked} onChange={(e) => setSource(e.target.value)}>
                    <option value="current">{currentSource}</option>
                    <option value="text">示例或自填文本</option>
                  </select>
                </label>
              )}
              {(source === 'text' || !currentSource) && (
                <label>
                  试用文本
                  <textarea
                    rows={3}
                    value={sample}
                    maxLength={250000}
                    disabled={locked}
                    onChange={(e) => setSample(e.target.value)}
                  />
                </label>
              )}
              <p className="sb-muted">用当前模型试生成，结果仅在本窗口显示。</p>
            </div>
          )}
        </>
      )}
      {draft.common && (
        <p className="sb-muted">这段要求会用于所有模板新生成的画布和网页总结。清空并保存即可移除。</p>
      )}
      {error && (
        <p className="sb-notice" role="alert">
          {error}
        </p>
      )}
      {phase && <p role="status">{phase}…</p>}
      {page === 'delete' ? (
        <>
          <p>删除「{draft.name}」？已生成的总结仍可查看。</p>
          <footer>
            <button className="sb-button" disabled={saving} onClick={onClose}>
              取消
            </button>
            <button className="sb-button" disabled={saving} onClick={() => save(true)}>
              确认删除
            </button>
          </footer>
        </>
      ) : (
        <footer>
          {draft.readOnly ? (
            <>
              <button className="sb-button" data-template-action="new" onClick={() => navigate('new')}>
                新建模板
              </button>
              <button className="sb-button" data-template-action="copy" onClick={() => navigate('copy')}>
                复制为新模板
              </button>
              <button className="sb-button" data-template-action="common" onClick={() => navigate('common')}>
                编辑共用提示词
              </button>
              {!SUMMARY_PRESETS.some((item) => item.id === draft.id) && (
                <button
                  className="sb-button"
                  data-template-action="delete"
                  onClick={() => navigate('delete')}
                >
                  删除模板
                </button>
              )}
            </>
          ) : (
            <>
              {editing &&
                (phase ? (
                  <button type="button" className="sb-button" onClick={stopGeneration}>
                    取消生成
                  </button>
                ) : result ? (
                  <button
                    type="button"
                    className="sb-button"
                    disabled={saving}
                    onClick={() => {
                      setResult(null);
                      setError('');
                      requestAnimationFrame(() => promptInput.current?.focus());
                    }}
                  >
                    返回修改
                  </button>
                ) : (
                  <button
                    type="button"
                    className="sb-button sb-primary"
                    disabled={saving || (!instructions && !draft.prompt.trim()) || !validRules || !hasSample}
                    onClick={() => generate(draftBeforeTrial ? 'promptAndTrial' : 'trial')}
                  >
                    {draftBeforeTrial ? '起草并试生成' : '试生成'}
                  </button>
                ))}
              <button
                className={result || draft.common ? 'sb-button sb-primary' : 'sb-button'}
                title={
                  editing && pendingRequirements ? '先按新要求生成提示词，或直接修改模板提示词' : undefined
                }
                disabled={
                  locked ||
                  (!draft.common &&
                    (pendingRequirements ||
                      (!result && !draft.name.trim()) ||
                      !draft.prompt.trim() ||
                      !validRules))
                }
                onClick={() => save()}
              >
                {saving ? '正在保存…' : draft.common ? '保存共用提示词' : '保存模板'}
              </button>
            </>
          )}
        </footer>
      )}
    </>
  );
}
