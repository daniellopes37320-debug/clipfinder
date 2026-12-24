export function combineSignals(...signals) {
  const sources = signals.filter(Boolean);
  if (!sources.length) return undefined;
  if (sources.length === 1) return sources[0];
  if (typeof AbortSignal.any === 'function') return AbortSignal.any(sources);
  const controller = new AbortController();
  for (const signal of sources) {
    if (signal.aborted) {
      controller.abort(signal.reason);
      break;
    }
    signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true });
  }
  return controller.signal;
}
