import React, { useState } from 'react';
import { summaryTemplates } from '../shared/summary-templates.js';
import { useLearning } from './features/context.jsx';
import SummaryTemplateEditor from './summary-template-editor.jsx';
import { runTemplatePreview } from './template-preview.js';
import { modelForRoute } from '../shared/model-route.js';

export default function SummaryTemplatePicker({
  value,
  onChange,
  surface,
  disabled,
  currentSource,
  startPreview,
  modelRoute,
  modelOptions,
}) {
  const { settings, update, api, models } = useLearning(),
    templates = summaryTemplates(settings?.summaryTemplates);
  const selected = templates.find((item) => item.id === value);
  const model = modelForRoute(modelOptions ?? models ?? [], modelRoute);
  const modelName =
    model?.name || model?.id || (modelRoute?.model !== 'default' && modelRoute?.model) || '沿用默认模型';
  const [editor, setEditor] = useState(null);
  return (
    <div className="sb-template-picker">
      <label>
        总结模板
        <select
          value={value}
          disabled={disabled}
          onChange={(e) => (e.target.value === ':new' ? setEditor('new') : onChange(e.target.value))}
        >
          {!selected && (
            <option value={value} disabled>
              模板已删除，请重新选择
            </option>
          )}
          {templates.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
          <optgroup label="模板操作">
            <option value=":new" disabled={!settings}>
              新建模板…
            </option>
          </optgroup>
        </select>
      </label>
      <button
        type="button"
        className="sb-button"
        disabled={disabled || !settings}
        onClick={() => setEditor('manage')}
      >
        管理模板
      </button>
      {editor && (
        <SummaryTemplateEditor
          template={selected}
          templates={templates}
          surface={surface}
          common={settings?.summaryTemplateCommon}
          createNew={editor === 'new'}
          currentSource={currentSource}
          modelName={modelName}
          draftPrompt={(requirements, draft, signal, progress) =>
            runTemplatePreview(
              api,
              () =>
                api('execute', {
                  action: 'summaryTemplates.draftPrompt',
                  surface,
                  requirements,
                  draft,
                  ...(modelRoute ? { route: modelRoute } : {}),
                }),
              signal,
              progress,
            )
          }
          preview={(draft, text, signal, progress) =>
            runTemplatePreview(api, () => startPreview(draft, text, signal), signal, progress)
          }
          update={update}
          onClose={() => setEditor(null)}
          onSelect={onChange}
        />
      )}
    </div>
  );
}
