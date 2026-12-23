/**
 * Create a debounced refresh scheduler for the HUD that merges partial invalidations
 * and allows full refreshes to supersede pending partial views.
 *
 * @param {(parts: string[]|null) => void} onFlush - Callback invoked with merged parts or null on full refresh
 * @param {object} [options]
 * @param {(fn: Function, delay?: number) => any} [options.setTimeoutFn] - Timer function (default: window.setTimeout)
 * @param {(id: any) => void} [options.clearTimeoutFn] - Timer cancel function (default: window.clearTimeout)
 * @param {number} [options.debounceMs] - Milliseconds to debounce (default: 16)
 * @returns {(parts?: string[]) => void} Refresh request trigger
 */
export function createHudRefreshScheduler(onFlush, {
  setTimeoutFn = globalThis.setTimeout,
  clearTimeoutFn = globalThis.clearTimeout,
  debounceMs = 16
} = {}) {
  let timerId = null;
  let isFullRefresh = false;
  let pendingParts = new Set();

  function flush() {
    timerId = null;
    const partsToFlush = isFullRefresh ? null : Array.from(pendingParts);
    isFullRefresh = false;
    pendingParts.clear();
    onFlush(partsToFlush);
  }

  return function requestRefresh(parts) {
    if (!parts || !Array.isArray(parts)) {
      isFullRefresh = true;
      pendingParts.clear();
    } else if (!isFullRefresh) {
      for (const part of parts) {
        if (part) pendingParts.add(part);
      }
    }

    if (timerId !== null) {
      clearTimeoutFn(timerId);
    }
    timerId = setTimeoutFn(flush, debounceMs);
  };
}

