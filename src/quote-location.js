import { CaptureUpdateAction, getCommonBounds } from '@excalidraw/excalidraw';
import { isQuoteCard, ownedCardElements } from '../shared/canvas-quotes.js';

// A long passage opens at its first line instead of shrinking an entire column of text to fit.
export function focusQuote(api, root, id) {
  const elements = api?.getSceneElements();
  const owner = elements?.find((e) => e.id === id && isQuoteCard(e));
  const stage = root?.querySelector('.excalidraw')?.getBoundingClientRect();
  if (!owner) return false;
  if (!stage?.width || !stage.height) return null;
  const card = ownedCardElements(owner, elements);
  const [x1, y1, x2, y2] = getCommonBounds(card);
  const left = stage.width >= 740 ? 224 : 14,
    top = stage.height > 220 ? 50 : 14;
  const w = Math.max(1, stage.width - left - 14),
    h = Math.max(1, stage.height - top - 36);
  const zoom = Math.max(0.1, Math.min(1, w / Math.max(1, x2 - x1), Math.max(0.8, h / Math.max(1, y2 - y1))));
  api.refresh();
  api.setActiveTool({ type: 'selection' });
  api.updateScene({
    appState: {
      selectedElementIds: Object.fromEntries(card.map((e) => [e.id, true])),
      selectedGroupIds: owner.customData.studyboard.groupId
        ? { [owner.customData.studyboard.groupId]: true }
        : {},
      zoom: { value: zoom },
      scrollX: (left + w / 2) / zoom - (x1 + x2) / 2,
      scrollY: (y2 - y1) * zoom > h ? top / zoom - y1 : (top + h / 2) / zoom - (y1 + y2) / 2,
    },
    captureUpdate: CaptureUpdateAction.NEVER,
  });
  return true;
}
