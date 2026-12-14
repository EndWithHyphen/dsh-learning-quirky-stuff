export async function runTemplatePreview(api, start, signal, onProgress) {
  let id;
  function release() {
    if (!id) return;
    const closing = id;
    id = null;
    return api('execute', { action: 'summaryTemplates.closePreview', id: closing }).catch(() => {});
  }
  signal.addEventListener('abort', release, { once: true });
  try {
    signal.throwIfAborted();
    id = (await start()).id;
    while (true) {
      signal.throwIfAborted();
      const state = await api('execute', { action: 'summaryTemplates.previewStatus', id });
      signal.throwIfAborted();
      if (state.status === 'done') return state.result;
      if (state.status === 'error') throw new Error(state.error);
      onProgress(state.phase);
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
  } finally {
    signal.removeEventListener('abort', release);
    await release();
  }
}
