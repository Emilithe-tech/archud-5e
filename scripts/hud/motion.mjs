/**
 * The Action HUD's motion that a stylesheet can't express. Renders replace the markup, so a tab that changes is
 * animated from where and how big it was drawn before the render (FLIP). Everything here moves with transforms and
 * opacity only, which the browser runs off the main thread: Foundry being busy (a document update, a canvas redraw)
 * can't make it stutter.
 */

/** Category tabs move and resize; the other toggles only change colour. */
const CATEGORY_TABS = ".ah-rail .ah-rtabs button";
const TOGGLES = ".ah-rail .ah-tools button, .ah-rail .ah-zone.r button[data-rtab], .ah-rail .ah-modes button[data-mode], .ah-tfilt button";
const EASING = "cubic-bezier(0.2, 0.7, 0.3, 1)";
/** How far a composer stands above the cards (326 px against 182): the middle rises and sinks by this much. */
const COMPOSER_RISE = 144;

const reducedMotion = () => Boolean(globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);

/** Which button this is across renders: its action and what it opens. */
const buttonKey = button => `${button.dataset.action}:${button.dataset.tab ?? button.dataset.list ?? button.dataset.rtab ?? button.dataset.timing ?? button.dataset.mode ?? ""}`;

/** The scale a tab's box (its ::before) is drawn at right now, so an interrupted animation continues from where it is. */
function boxScale(button) {
  const value = getComputedStyle(button, "::before").scale;
  if (!value || value === "none") return [1, 1];
  const [x, y = x] = value.split(" ").map(Number);
  return [Number.isFinite(x) ? x : 1, Number.isFinite(y) ? y : 1];
}

/** Before a render: where each tab is drawn (HUD pixels) and how each toggle looks. */
export function captureTabs(root, scale = 1) {
  const looks = new Map();
  for (const button of root.querySelectorAll(CATEGORY_TABS)) {
    // a tab out of the row (in the More menu) isn't drawn
    if (!button.offsetWidth) continue;
    const rect = button.getBoundingClientRect();
    const [sx, sy] = boxScale(button);
    looks.set(buttonKey(button), { tab: true, on: button.classList.contains("on"), left: rect.left / scale, top: rect.top / scale,
      width: button.offsetWidth * sx, height: button.offsetHeight * sy });
  }
  for (const button of root.querySelectorAll(TOGGLES)) {
    const style = getComputedStyle(button);
    looks.set(buttonKey(button), { on: button.classList.contains("on"), backgroundColor: style.backgroundColor, boxShadow: style.boxShadow, color: style.color });
  }
  return looks;
}

/**
 * After a render: every tab glides from where it was to where it is; its box scales from its old size (origin top
 * left), so an opening tab grows out of its icon and a closing one shrinks back to it. A tab that turned on or off
 * fades its label and count in.
 */
export function playTabs(root, before, scale = 1) {
  if (!before || reducedMotion()) return;
  const timing = { duration: 220, easing: EASING };
  for (const button of root.querySelectorAll(CATEGORY_TABS)) {
    const old = before.get(buttonKey(button));
    if (!old?.tab || !button.offsetWidth || typeof button.animate !== "function") continue;
    const on = button.classList.contains("on");
    const rect = button.getBoundingClientRect();
    const dx = old.left - rect.left / scale, dy = old.top - rect.top / scale;
    const sx = old.width / Math.max(1, button.offsetWidth), sy = old.height / Math.max(1, button.offsetHeight);
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) button.animate([{ translate: `${dx}px ${dy}px` }, { translate: "0 0" }], timing);
    if (Math.abs(sx - 1) > 0.01 || Math.abs(sy - 1) > 0.01) button.animate([{ scale: `${sx} ${sy}` }, { scale: "1 1" }], { ...timing, pseudoElement: "::before" });
    if (old.on === on) continue;
    for (const part of button.querySelectorAll(":scope > span, :scope > b")) {
      part.animate([{ opacity: 0, translate: "-6px 0" }, { opacity: 1, translate: "0 0" }], { duration: 180, delay: on ? 60 : 110, easing: EASING, fill: "backwards" });
    }
  }
  for (const button of root.querySelectorAll(TOGGLES)) {
    const old = before.get(buttonKey(button));
    const on = button.classList.contains("on");
    if (!old || old.tab || old.on === on || typeof button.animate !== "function") continue;
    const style = getComputedStyle(button);
    button.animate([{ backgroundColor: old.backgroundColor, boxShadow: old.boxShadow, color: old.color },
      { backgroundColor: style.backgroundColor, boxShadow: style.boxShadow, color: style.color }], { duration: 180, easing: EASING });
  }
}

/** Before the render that swaps a composer for the cards: it sinks to the cards' height behind the rail as its content fades. */
export async function sinkComposer(root) {
  const middle = root?.querySelector(".ah-mid.up");
  if (!middle || reducedMotion() || typeof middle.animate !== "function") return;
  middle.querySelector(".ah-cp")?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: "ease-in", fill: "forwards" });
  await middle.animate([{ translate: "0 0" }, { translate: `0 ${COMPOSER_RISE}px` }], { duration: 170, easing: "cubic-bezier(0.4, 0, 0.7, 0.2)", fill: "forwards" }).finished.catch(() => {});
}
