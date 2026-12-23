/**
 * The Display page's sizes: HUD size and the composer's minimum and maximum height, each typed into its box or picked
 * from its list, in px or percent. HUD size: "auto" (fit the screen) or a fraction (1.1 = 110%). A composer height: "326"
 * (px, the HUD's own pixels at its size) or "40%" (of the window's height, so it follows the window).
 */

export const SCALE_MIN = 50, SCALE_MAX = 200;
export const SCALE_PRESETS = Object.freeze([75, 90, 100, 110, 125, 150, 175, 200]);
export const HEIGHT_PRESETS = Object.freeze([25, 30, 35, 40, 45, 50, 55]);
/** Composer heights: px between these, or a percent of the window between these. */
export const HEIGHT_PX = Object.freeze({ min: 200, max: 1200 });
export const HEIGHT_PCT = Object.freeze({ min: 15, max: 90 });
export const COMPOSER_DEFAULT = 326;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/** HUD size typed any way ("110", "110%", "1.1", "Fit") or a stored value: "auto", or a fraction; null when it isn't one. */
export function parseScale(text) {
  const raw = String(text ?? "").trim().toLowerCase();
  if (!raw) return null;
  if (raw === "auto" || raw === "fit" || raw.startsWith("fit ")) return "auto";
  const number = Number(raw.replace(/%$/, "").trim());
  if (!Number.isFinite(number) || number <= 0) return null;
  // 0.5 … 2 reads as a fraction, anything bigger as percent
  const pct = raw.endsWith("%") || number > 3 ? number : number * 100;
  return Math.round(clamp(pct, SCALE_MIN, SCALE_MAX)) / 100;
}

/** What the HUD size box shows: { auto, pct } (pct is the size in percent, or null when it fits the screen). */
export function scaleOf(stored) {
  const value = parseScale(stored);
  return value === null || value === "auto" ? { auto: true, pct: null } : { auto: false, pct: Math.round(value * 100) };
}

/** A composer height typed any way ("432", "432px", "432 px", "40%", 432) or stored: { unit: "px" | "%", value }, or null. */
export function parseHeight(text) {
  const raw = String(text ?? "").trim().toLowerCase().replace(/\s+/g, "");
  if (!raw) return null;
  const pct = raw.endsWith("%");
  const number = Number(raw.replace(/(px|%)$/, ""));
  if (!Number.isFinite(number) || number <= 0) return null;
  return pct ? { unit: "%", value: Math.round(clamp(number, HEIGHT_PCT.min, HEIGHT_PCT.max)) }
    : { unit: "px", value: Math.round(clamp(number, HEIGHT_PX.min, HEIGHT_PX.max)) };
}

/** The stored form of a height: "432" or "40%". */
export const heightText = height => (height.unit === "%" ? `${height.value}%` : String(height.value));

/** A height as CSS inside the HUD: px as they are; a percent of the window, in the HUD's own pixels (it's scaled). */
export function heightCss(stored, fallback = COMPOSER_DEFAULT) {
  const height = parseHeight(stored) ?? { unit: "px", value: fallback };
  return height.unit === "%" ? `calc(${height.value}vh / var(--ah-scale, 1))` : `${height.value}px`;
}

/** A height in the HUD's own pixels, for this window and HUD size. */
export function heightPx(stored, { windowHeight = globalThis.innerHeight ?? 1080, scale = 1, fallback = COMPOSER_DEFAULT } = {}) {
  const height = parseHeight(stored) ?? { unit: "px", value: fallback };
  return height.unit === "%" ? Math.round((windowHeight * height.value) / 100 / (scale || 1)) : height.value;
}

/** A height in percent of this window (what the box shows beside px). */
export const heightPct = (stored, { windowHeight = globalThis.innerHeight ?? 1080, scale = 1, fallback = COMPOSER_DEFAULT } = {}) =>
  Math.round((heightPx(stored, { windowHeight, scale, fallback }) * (scale || 1) * 100) / (windowHeight || 1080));
