export const widgetMeta = (element) => element?.customData?.studyboard || {};

// Older web captures put their source in Excalidraw's clickable link field.
// Keep that provenance on the element, including both parts of a converted excerpt.
export function migrateWebCaptureLinks(scene) {
  const sources = new Map(),
    converted = new Map(),
    excerpts = new Map();
  for (const e of scene.elements) {
    if (!/^https?:\/\//i.test(e.link || '')) continue;
    const m = widgetMeta(e);
    if (m.webSource?.url) continue;
    const excerpt = e.type === 'text' && m.webSource && /^excerpt-[a-f0-9]{32}$/.test(e.id);
    const quote = m.role === 'background' && m.widget === 'quote' && /^quote-[a-f0-9]{32}$/.test(e.id);
    if (!excerpt && !quote) continue;
    const source = { ...m.webSource, title: m.webSource?.title || m.values?.source || '', url: e.link };
    sources.set(e.id, source);
    if (excerpt && m.role === 'passage') converted.set(m.widgetId, source);
    if (excerpt && !m.role) {
      const key = JSON.stringify([e.link, source.title]);
      if (!excerpts.has(key)) excerpts.set(key, []);
      excerpts.get(key).push(e.originalText ?? e.text ?? '');
    }
  }
  if (!sources.size) return scene;
  const elements = scene.elements.map((e) => {
    const m = widgetMeta(e);
    let source = sources.get(e.id);
    if (!source && m.widget === 'quote' && !m.webSource?.url && e.link) {
      source = converted.get(e.id);
      if (
        !source &&
        m.values?.text &&
        excerpts.get(JSON.stringify([e.link, m.values.source]))?.some((text) => text.includes(m.values.text))
      )
        source = { title: m.values.source, url: e.link };
    }
    if (!source || source.url !== e.link) return e;
    return { ...e, link: null, customData: { ...e.customData, studyboard: { ...m, webSource: source } } };
  });
  return { ...scene, elements };
}

export function isQuoteCard(element) {
  const data = widgetMeta(element);
  return !element.isDeleted && data.role === 'background' && data.widget === 'quote';
}
export function latestWebQuoteId(board) {
  if (!board.webQuoteReceipts?.length) return null;
  const live = new Set(board.scene.elements.filter(isQuoteCard).map((e) => e.id));
  return board.webQuoteReceipts.findLast((id) => live.has(id)) || null;
}

export function ownedCardElements(owner, elements) {
  const data = widgetMeta(owner),
    group = owner.groupIds?.find((id) => id === data.groupId) || owner.groupIds?.[0];
  return elements.filter(
    (e) =>
      e.id === owner.id ||
      (group && e.groupIds?.includes(group) && widgetMeta(e).widgetId === (data.widgetId || owner.id)) ||
      (data.widget === 'concept' && e.type === 'text' && e.containerId === owner.id),
  );
}

export function readQuoteValues(owner, elements) {
  const stored = widgetMeta(owner).values;
  const values = {
    text: typeof stored?.text === 'string' ? stored.text : '',
    source: typeof stored?.source === 'string' ? stored.source : '',
  };
  for (const child of ownedCardElements(owner, elements)) {
    const { field, renderedText } = widgetMeta(child);
    if (child.isDeleted || child.type !== 'text' || child.text === renderedText) continue;
    const original = child.originalText ?? child.text;
    if ((field === 'text' || field === 'source') && typeof original === 'string') values[field] = original;
  }
  return values;
}

export function canvasQuotes(elements) {
  const owners = elements.filter(isQuoteCard);
  if (!owners.length) return [];
  const editedFields = new Map();
  for (const child of elements) {
    const { widgetId, field, renderedText } = widgetMeta(child);
    if (!widgetId || (field !== 'text' && field !== 'source') || child.text === renderedText) continue;
    if (!editedFields.has(widgetId)) editedFields.set(widgetId, []);
    editedFields.get(widgetId).push(child);
  }
  return owners
    .map((owner) => ({
      id: owner.id,
      ...readQuoteValues(owner, editedFields.get(widgetMeta(owner).widgetId || owner.id) || []),
    }))
    .filter((quote) => quote.text.trim());
}
