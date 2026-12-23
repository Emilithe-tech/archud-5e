/**
 * The mouse wheel over the HUD's rules text. A wheel notch is about 100px, most of a condition card's six lines or a
 * good part of the Rules view, so a notch moves two lines here. Trackpads (small pixel steps) keep their own smooth
 * scrolling; Ctrl and Shift keep theirs too.
 */
export const TEXT_AREAS = ".pt-cctext, .pt-rules, .cr-rules, .al-detail .tx";
export const LINES_PER_NOTCH = 2;

/** How far one wheel event moves the text, in px: two lines a notch; null for a trackpad's fine steps. */
export function wheelStep({ deltaY = 0, deltaMode = 0 } = {}, lineHeight = 18) {
  if (!deltaY) return 0;
  if (deltaMode === 0 && Math.abs(deltaY) < 50) return null;
  // pixels: a notch is 100–150 depending on the screen's scaling; lines: 3 a notch; pages: many
  const notches = deltaMode === 1 ? Math.abs(deltaY) / 3 : deltaMode === 2 ? Math.abs(deltaY) * 3 : Math.abs(deltaY) / 120;
  return Math.sign(deltaY) * Math.max(1, Math.round(notches)) * LINES_PER_NOTCH * lineHeight;
}

/** The nearest box from `start` up to `stop` that scrolls and has more than it shows. */
export function scrollBox(start, stop, style = globalThis.getComputedStyle) {
  for (let node = start; node; node = node.parentElement) {
    if (/(auto|scroll)/.test(style(node).overflowY) && node.scrollHeight > node.clientHeight + 1) return node;
    if (node === stop) break;
  }
  return null;
}

/** Wheel handler for a HUD part: true when it moved the text itself. */
export function gentleTextWheel(event, root, style = globalThis.getComputedStyle) {
  const text = event?.target?.closest?.(TEXT_AREAS);
  if (!text || event.ctrlKey || event.shiftKey) return false;
  const box = scrollBox(text, root, style);
  if (!box) return false;
  const line = parseFloat(style(text.querySelector?.("p") ?? text).lineHeight) || 18;
  const step = wheelStep(event, line);
  if (!step) return false;
  const next = Math.max(0, Math.min(box.scrollHeight - box.clientHeight, box.scrollTop + step));
  if (next === box.scrollTop) return false;
  event.preventDefault();
  box.scrollTop = next;
  return true;
}
