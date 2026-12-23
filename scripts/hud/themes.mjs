/**
 * HUD themes. A theme is one of: Sheet (D&D red sidebars, parchment, a near-black tab strip), Dark, My class (the sheet
 * tinted with the character's class colours), one theme per class, or one of the player's own. A
 * theme sets seven parts: Main (--pf-red: sidebars and headers), Strip (--pf-blue: the tab strip), Trim (--pf-gold:
 * gold lines and labels; Border in the editor), Panel (the middle: parchment or plain), Text (--ah-ink on the dark
 * parts), and the display and body fonts. The stylesheet works out every other shade from them. Picking: one A–Z list
 * with three breaks, Custom first (your own and imported, left out while there are none), then ArcVeil Themes (My class
 * first, then Sheet and Dark), then Class Themes. No sorting and nothing folds. Search reads names and colour words; a
 * break with nothing found is left out. One colour at a time, sorted by the colour a part uses: your own themes set
 * their colours one by one, in five categories (THEME_CATEGORIES). Text first; then Main, Footer and Border, each the
 * theme's own colour with every part that uses it below it (Main: Right side, Turn tab, Selected tab, End Turn,
 * Highlights; Footer: Movement, Tabs and each of the 11, Buttons and each of the 8; Border: Actions, Bonus
 * actions, Reactions, Portrait frames); then Cards (Panel and each kind). A colour that isn't set follows its category's colour (or keeps
 * ArcHUD's own), so a theme looks as it did until a colour is set. A tab with its own colour keeps it when it's the
 * selected tab, lit. Text: Size, Font (with Bold and Italic) and Color, each for all text at once or one kind at a
 * time. Size and Font go by the kind of text, told apart by its face (TEXT_KINDS: Titles and names, Labels, Numbers,
 * Text, Rules text; the stylesheet routes every font through --arc-t{f,z,w,i}-<kind>); Color goes
 * by where the text sits (Side text, Labels, Portrait names, Footer text), so a colour stays readable on its own
 * ground. A kind follows the all-text value until it has its own.
 */
import { setting } from "./constants.mjs";

/**
 * [main, strip] for each class: the main colour tints sidebars and headers, the strip colour the tab bar. Every main is
 * dark enough for the HUD's cream text (7:1).
 */
export const CLASS_COLORS = Object.freeze({
  artificer: ["#6a4314", "#2a3440"], barbarian: ["#7d2c14", "#3b2a1a"], bard: ["#5e2a60", "#1f2a5e"], cleric: ["#46525f", "#5f4a15"],
  druid: ["#47501f", "#3b2a18"], fighter: ["#64392a", "#2a3440"], monk: ["#1c5266", "#3a2a1a"], paladin: ["#5f4f1c", "#26304f"],
  ranger: ["#2f5540", "#3a2a1a"], rogue: ["#363835", "#5e1a1a"], sorcerer: ["#761f1f", "#2a1f5e"], warlock: ["#52296b", "#1f3a2e"], wizard: ["#24448a", "#3a1f5e"]
});

/** The D&D look, for drawing Sheet and for filling the parts a theme leaves empty. */
export const SHEET_PARTS = Object.freeze({ main: "#6a1216", strip: "#1f1b19", trim: "#dcc694", text: "#f3e9d2", panel: "parchment", display: "", body: "" });
/**
 * Dark: the sheet's styles with charcoal sidebars and strip, muted gold trim and a dark middle panel, so every part of
 * the HUD is drawn by the same rules as the other themes. The dimmed labels on its sidebars read at 4.5:1.
 */
const DARK_PARTS = Object.freeze({ main: "#2a2630", strip: "#1d1b22", trim: "#d1aa52", text: "#eee3d1", panel: "dark", display: "", body: "" });
export const PANELS = Object.freeze(["parchment", "plain", "dark"]);
export const FAMILIES = Object.freeze(["red", "brown", "gold", "green", "blue", "purple", "grey"]);
/** Colour words search understands, per family. */
const FAMILY_WORDS = {
  red: ["red", "reds", "crimson", "maroon", "scarlet"], brown: ["brown", "browns", "orange", "bronze", "copper", "rust"],
  gold: ["gold", "golds", "yellow", "amber"], green: ["green", "greens", "olive", "forest"], blue: ["blue", "blues", "teal", "navy", "cyan"],
  purple: ["purple", "purples", "violet", "pink", "magenta", "plum"], grey: ["grey", "greys", "gray", "grays", "black", "dark", "silver", "steel"]
};

const HEX = /^#[0-9a-f]{6}$/i;
const hex = value => (HEX.test(String(value ?? "")) ? String(value).toLowerCase() : "");

/* ---------- a theme's colours, one by one ---------- */

/** The footer's tabs and buttons, as the HUD has them (data-tab, and the buttons' own names). */
export const TABS = Object.freeze(["all", "favorites", "saved", "strikes", "spells", "feats", "basic", "proficiencies", "items", "companions", "macros"]);
export const BUTTONS = Object.freeze(["held", "plan", "history", "target", "chat", "recall", "scan", "minimize"]);
/** Card colors: each kind's own colour on the sheet (the stylesheet's --ah-k-*). */
export const CARD_KINDS = Object.freeze({ strike: "#7a120c", action: "#4a4440", reaction: "#002664", spell: "#3c005e", skill: "#2f6a4c", item: "#786452" });
/** Every colour a theme of your own can set besides Main, Strip, Trim and Text. */
export const ELEMENT_KEYS = Object.freeze([
  "right", "turn", "hl", "end", ...Object.keys(CARD_KINDS).map(kind => `card-${kind}`),
  "act", "bn", "rx", "move", "tabon", "tabs", ...TABS.map(tab => `tab-${tab}`), "btn", ...BUTTONS.map(button => `btn-${button}`),
  "frame", "labels", "ftext", "names"
]);
/** Text colours, by where the text sits: Side text (the theme's Text), Labels, Portrait names, Footer text. */
export const TEXT_COLOURS = Object.freeze(["text", "labels", "names", "ftext"]);
/**
 * Where each setting sits in the editor. A category with a lead starts with that colour, and every part below uses it
 * until it has its own. Rows are colour keys, "panel", a group that opens to its own rows (its lead sets them all), or
 * one of Text's three: Size, Font (with Bold and Italic) and Color, each opening to every kind.
 */
export const THEME_CATEGORIES = Object.freeze([
  { id: "text", rows: [{ prop: "size" }, { prop: "font" }, { prop: "color", lead: "tall", items: TEXT_COLOURS }] },
  { id: "main", lead: "left", rows: ["right", "turn", "tabon", "end", "hl"] },
  { id: "footer", lead: "foot", rows: ["move", { group: "tabs", lead: "tabs", items: TABS.map(tab => `tab-${tab}`) },
    { group: "btn", lead: "btn", items: BUTTONS.map(button => `btn-${button}`) }] },
  { id: "border", lead: "trim", rows: ["act", "bn", "rx", "frame"] },
  { id: "cards", rows: ["panel", ...Object.keys(CARD_KINDS).map(kind => `card-${kind}`)] }
]);
/** The four colours a theme always had, by their new names. */
export const BASE_KEYS = Object.freeze({ left: "main", foot: "strip", trim: "trim", text: "text" });
/** What a colour follows while it isn't set (a key of elementValues), or its own fixed default. */
const FOLLOWS = {
  right: "left", turn: "left", hl: "left", end: "left", tabon: "left", act: "trim", bn: "trim", rx: "trim", labels: "trim",
  move: "dark", tabs: "dark", btn: "dark", ...Object.fromEntries(TABS.map(tab => [`tab-${tab}`, "tabs"])),
  ...Object.fromEntries(BUTTONS.map(button => [`btn-${button}`, "btn"]))
};
const FIXED = { ...Object.fromEntries(Object.entries(CARD_KINDS).map(([kind, colour]) => [`card-${kind}`, colour])), frame: "#efe4c8", ftext: "#fffaf0", names: "#fffaf0" };
/** "#rrggbb" mixed with another, as the stylesheet's color-mix does it. */
export function mixHex(a, share, b = "#000000") {
  const ca = hex(a) || "#000000", cb = hex(b) || "#000000";
  return `#${[1, 3, 5].map(i => Math.round(parseInt(ca.slice(i, i + 2), 16) * share + parseInt(cb.slice(i, i + 2), 16) * (1 - share)).toString(16).padStart(2, "0")).join("")}`;
}
/** Only the colours a theme can set, as #rrggbb. */
export function cleanColors(raw) {
  const out = {};
  for (const key of ELEMENT_KEYS) { const value = hex(raw?.[key]); if (value) out[key] = value; }
  return out;
}
/**
 * Every colour of a theme as the HUD draws it: { key: { value, set, follows } }. Left side, Footer color, Trim color and Text color
 * are the theme's Main, Strip, Trim and Text ("set" when they aren't the sheet's own); the rest are set or follow another.
 */
export function elementValues(theme) {
  const parts = theme?.parts ?? SHEET_PARTS, own = theme?.own ?? {}, colors = own.colors ?? {};
  // Text's Color row: every kind of text that hasn't its own colour takes it
  const all = hex(own.type?.all?.color);
  const out = {
    left: { value: parts.main, set: parts.main !== SHEET_PARTS.main, follows: null },
    foot: { value: parts.strip, set: parts.strip !== SHEET_PARTS.strip, follows: null },
    trim: { value: own.trim || parts.trim, set: Boolean(own.trim), follows: null },
    tall: { value: all || own.text || parts.text, set: Boolean(all), follows: null },
    text: { value: own.text || all || parts.text, set: Boolean(own.text), follows: !own.text && all ? "tall" : null },
    dark: { value: mixHex(parts.strip, 0.62), set: false, follows: "foot" }
  };
  for (const key of ELEMENT_KEYS) {
    const value = hex(colors[key]);
    const follows = all && TEXT_COLOURS.includes(key) ? "tall" : FOLLOWS[key] ?? null;
    out[key] = { value: value || (follows ? out[follows].value : FIXED[key]), set: Boolean(value), follows };
  }
  return out;
}

/* ---------- text: size, font (with Bold and Italic) for all text or one kind at a time ---------- */

/** The HUD's text in five kinds, by its face (what the stylesheet falls back to). */
export const TEXT_KINDS = Object.freeze({ titles: "Modesto Condensed", labels: "Roboto Condensed", numbers: "Roboto", body: "Roboto", rules: "Roboto Slab" });
const FACE_STACKS = { titles: "\"Modesto Condensed\", \"Palatino Linotype\", Georgia, serif", labels: "\"Roboto Condensed\", \"Arial Narrow\", sans-serif", numbers: "Roboto, Signika, sans-serif",
  body: "Roboto, Signika, sans-serif", rules: "\"Roboto Slab\", Georgia, serif" };
export const SIZE_MIN = 70, SIZE_MAX = 150, SIZE_STEP = 10;
const TYPE_PROPS = ["size", "font", "bold", "italic"];
/**
 * A theme's text settings, cleaned: { all: { size, font, bold, italic, color }, <kind>: { size, font, bold, italic } },
 * each only what's set. Display (now Titles and names) and Body (now Rules text).
 */
export function cleanType(raw, { display = "", body = "" } = {}) {
  const one = (v, withColour) => {
    const out = {};
    const size = Math.round(Number(v?.size));
    if (size >= SIZE_MIN && size <= SIZE_MAX) out.size = size;
    const font = String(v?.font ?? "").trim().slice(0, 80);
    if (font) out.font = font;
    if (typeof v?.bold === "boolean") out.bold = v.bold;
    if (typeof v?.italic === "boolean") out.italic = v.italic;
    if (withColour && hex(v?.color)) out.color = hex(v.color);
    return out;
  };
  const out = { all: one(raw?.all, true) };
  for (const kind of Object.keys(TEXT_KINDS)) out[kind] = one(raw?.[kind], false);
  if (display && !out.titles.font) out.titles.font = String(display);
  if (body && !out.rules.font) out.rules.font = String(body);
  for (const key of Object.keys(out)) if (!Object.keys(out[key]).length) delete out[key];
  return out;
}
/** What each kind of text is drawn with: { size (percent), font ("" = its own face), face, bold, italic, own: which it sets itself }. */
export function typeValues(type) {
  const all = type?.all ?? {};
  return Object.fromEntries(Object.entries(TEXT_KINDS).map(([kind, face]) => {
    const own = type?.[kind] ?? {};
    const pick = prop => (own[prop] !== undefined ? own[prop] : all[prop]);
    return [kind, { size: pick("size") ?? 100, font: pick("font") ?? "", face: pick("font") || face, bold: Boolean(pick("bold")), italic: Boolean(pick("italic")),
      own: Object.fromEntries(TYPE_PROPS.map(prop => [prop, own[prop] !== undefined])) }];
  }));
}
const L = (key, fallback = key) => { const text = globalThis.game?.i18n?.localize?.(key); return text && text !== key ? text : fallback; };
const T = key => L(`ARCHUD.Settings.Theme.${key}`, key);

/** The class a character has most levels in, by its identifier. */
export function classSlugOf(actor) {
  const classes = [...(actor?.items ?? [])].filter(item => item?.type === "class").sort((a, b) => (Number(b.system?.levels) || 0) - (Number(a.system?.levels) || 0));
  return String(classes[0]?.system?.identifier || classes[0]?.identifier || classes[0]?.name || "").toLowerCase() || null;
}
/** A class's name. */
export const className = slug => L(`ARCHUD.Settings.Theme.Class.${slug}`, String(slug ?? "").replace(/^./, ch => ch.toUpperCase()));

/* ---------- colour ---------- */

function hls(value) {
  const h = hex(value) || "#808080";
  const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return { h: 0, l, s: 0 };
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  hue = (hue * 60 + 360) % 360;
  return { h: hue, l, s };
}
/** Which colour family a main colour falls in (by hue; nearly grey ones are Greys). */
export function family(value) {
  const { h, s } = hls(value);
  if (s < 0.15) return "grey";
  if (h >= 340 || h < 15) return "red";
  if (h < 40) return "brown";
  if (h < 60) return "gold";
  if (h < 160) return "green";
  if (h < 245) return "blue";
  return "purple";
}

/* ---------- the themes ---------- */

/** The player's own themes, cleaned up. */
export function mineList(raw = setting("customThemes", [])) {
  const list = Array.isArray(raw) ? raw : Object.values(raw ?? {});
  return list.filter(entry => entry?.id).map(entry => ({
    id: String(entry.id), name: String(entry.name || T("Untitled")).slice(0, 40),
    main: hex(entry.main) || SHEET_PARTS.main, strip: hex(entry.strip) || SHEET_PARTS.strip, trim: hex(entry.trim), text: hex(entry.text),
    panel: PANELS.includes(entry.panel) ? entry.panel : "parchment",
    colors: cleanColors(entry.colors), type: cleanType(entry.type, { display: entry.display, body: entry.body })
  }));
}

/** One theme by its id: "sheet", "dark", "my-class", "class:<slug>" or "mine:<id>". */
export function themeById(id, { actor = null, mine = mineList() } = {}) {
  const key = String(id ?? "");
  if (key === "dark") return { id: "dark", name: T("Dark"), kind: "built", style: "sheet", tint: true, parts: { ...DARK_PARTS },
    own: { trim: DARK_PARTS.trim, text: DARK_PARTS.text, panel: "dark" } };
  if (key === "my-class") {
    const slug = classSlugOf(actor);
    const colors = CLASS_COLORS[slug];
    return { id: "my-class", name: T("MyClass"), sub: slug ? className(slug) : "", kind: "built", style: "sheet", tint: Boolean(colors),
      parts: colors ? { ...SHEET_PARTS, main: colors[0], strip: colors[1] } : { ...SHEET_PARTS } };
  }
  if (key.startsWith("class:")) {
    const slug = key.slice(6);
    const colors = CLASS_COLORS[slug];
    if (colors) return { id: key, name: className(slug), kind: "class", style: "sheet", tint: true, parts: { ...SHEET_PARTS, main: colors[0], strip: colors[1] } };
  }
  if (key.startsWith("mine:")) {
    const own = mine.find(entry => entry.id === key.slice(5));
    if (own) {
      const { id: _id, name, colors: _colors, type: _type, ...parts } = own;
      return { id: key, name, kind: "mine", style: "sheet", tint: true, own, parts: { ...SHEET_PARTS, ...Object.fromEntries(Object.entries(parts).filter(([, v]) => v)) } };
    }
  }
  return { id: "sheet", name: T("Sheet"), kind: "built", style: "sheet", tint: false, parts: { ...SHEET_PARTS } };
}

/** What applyTheme puts on the HUD for a theme: null keeps the sheet's own look. */
export function themeVars(theme) {
  if (!theme || !theme.tint) return null;
  const parts = theme.parts;
  const own = theme.own ?? {};
  // Text's Color row: the kinds of text without their own colour take it
  const all = hex(own.type?.all?.color);
  const elements = { ...(own.colors ?? {}) };
  if (all) for (const key of TEXT_COLOURS) if (key !== "text" && !elements[key]) elements[key] = all;
  return { primary: parts.main, secondary: parts.strip, trim: own.trim || "", text: own.text || all || "", panel: own.panel || "parchment",
    elements, type: own.type ? typeValues(own.type) : null };
}

/** The theme in use. */
export const currentThemeId = () => String(setting("theme", "") ?? "") || "sheet";

/** Put a style on the HUD's root element: the two colours, and trim, text, panel, each colour and the text settings when the theme sets them. */
export function applyTheme(root, style, colors) {
  if (!root) return;
  const tinted = Boolean(colors) && style !== "dark";
  root.classList.toggle("ah-sheet", style !== "dark");
  root.classList.toggle("ah-tinted", tinted);
  root.classList.toggle("ah-panel-plain", tinted && colors.panel === "plain");
  root.classList.toggle("ah-panel-dark", tinted && colors.panel === "dark");
  const set = (prop, value) => (value ? root.style?.setProperty?.(prop, value) : root.style?.removeProperty?.(prop));
  set("--pf-red", tinted ? colors.primary : "");
  set("--pf-blue", tinted ? colors.secondary : "");
  set("--pf-gold", tinted ? hex(colors.trim) : "");
  set("--pf-gold-edge", tinted && hex(colors.trim) ? `color-mix(in srgb, ${hex(colors.trim)} 86%, #6a4a10)` : "");
  set("--ah-ink", tinted ? hex(colors.text) : "");
  // text, kind by kind (the stylesheet falls back to each kind's own face, size, weight and style)
  for (const kind of Object.keys(TEXT_KINDS)) {
    const t = tinted ? colors.type?.[kind] : null;
    set(`--arc-tf-${kind}`, t?.font ? fontStack(t.font, FACE_STACKS[kind]) : "");
    set(`--arc-tz-${kind}`, t && t.size !== 100 ? String(t.size / 100) : "");
    set(`--arc-tw-${kind}`, t?.bold ? "700" : "");
    set(`--arc-ti-${kind}`, t?.italic ? "italic" : "");
  }
  // one colour at a time: a class per colour that's set (arc-e-<key>) and its value (--arc-<key>); --arc-main keeps Main for the
  // parts that re-colour a whole area (Highlights re-colours the middle, but End Turn still follows Left side)
  set("--arc-main", tinted ? colors.primary : "");
  for (const key of ELEMENT_KEYS) {
    const value = tinted ? hex(colors.elements?.[key]) : "";
    root.classList.toggle(`arc-e-${key}`, Boolean(value));
    set(`--arc-${key}`, value);
  }
}
const fontStack = (font, fallback) => `"${String(font).replace(/["\\]/g, "")}", ${fallback}`;

/** The theme in use, on a HUD element, for this actor. */
export function applyCurrentTheme(root, actor) {
  const theme = themeById(currentThemeId(), { actor });
  applyTheme(root, theme.style, themeVars(theme));
  return theme;
}

/* ---------- the list, sorted and grouped ---------- */

/** Every theme there is, with what the cards show. */
export function allThemes({ actor = null, mine = mineList(), current = currentThemeId() } = {}) {
  const ids = ["sheet", "dark", "my-class", ...Object.keys(CLASS_COLORS).map(slug => `class:${slug}`), ...mine.map(entry => `mine:${entry.id}`)];
  return ids.map(id => {
    const theme = themeById(id, { actor, mine });
    const p = theme.parts;
    return { id, name: theme.name, sub: theme.sub ?? "", kind: theme.kind, mine: theme.kind === "mine", main: p.main, strip: p.strip, trim: p.trim, text: p.text,
      family: family(p.main), on: id === current };
  });
}

const byName = (a, b) => a.name.localeCompare(b.name);
/** Does a theme match what was typed: its name, or a colour word for its family. */
export function matches(entry, query) {
  const q = String(query ?? "").trim().toLowerCase();
  if (!q) return true;
  if (entry.name.toLowerCase().includes(q) || String(entry.sub ?? "").toLowerCase().includes(q)) return true;
  return (FAMILY_WORDS[entry.family] ?? []).some(word => word.startsWith(q) && q.length >= 3);
}

const OURS = ["my-class", "sheet", "dark"];
/** The breaks on the Theme page, in order. */
export const BREAKS = Object.freeze(["custom", "ours", "classes"]);
/**
 * The Theme page's list: Custom (your own, A–Z), ArcVeil Themes (My class, Sheet, Dark), Class Themes (A–Z). A break
 * with no themes (no custom ones yet, or nothing found) is left out.
 */
export function themeGroups(entries, { query = "" } = {}) {
  const found = entries.filter(entry => matches(entry, query));
  const items = {
    custom: found.filter(e => e.kind === "mine").sort(byName),
    ours: found.filter(e => e.kind === "built").sort((a, b) => OURS.indexOf(a.id) - OURS.indexOf(b.id) || byName(a, b)),
    classes: found.filter(e => e.kind === "class").sort(byName)
  };
  return BREAKS.filter(id => items[id].length).map(id => ({ id, label: T(`Break.${id}`), items: items[id], count: items[id].length }));
}

/* ---------- sharing ---------- */

const CODE = "archud-theme:";
/** A theme as a code to paste elsewhere. */
export function exportCode(theme) {
  const p = theme.parts ?? {};
  const own = theme.own ?? {};
  const data = { name: theme.name, main: p.main, strip: p.strip, trim: own.trim || "", text: own.text || "", panel: own.panel || "parchment" };
  const colors = cleanColors(own.colors);
  if (Object.keys(colors).length) data.colors = colors;
  const type = cleanType(own.type);
  if (Object.keys(type).length) data.type = type;
  const json = JSON.stringify(data);
  const b64 = globalThis.btoa ? globalThis.btoa(unescape(encodeURIComponent(json))) : Buffer.from(json, "utf8").toString("base64");
  return CODE + b64;
}
/** A pasted code back to a theme (without an id), or null. */
export function importCode(text) {
  const raw = String(text ?? "").trim();
  if (!raw.startsWith(CODE)) return null;
  try {
    const b64 = raw.slice(CODE.length);
    const json = globalThis.atob ? decodeURIComponent(escape(globalThis.atob(b64))) : Buffer.from(b64, "base64").toString("utf8");
    const data = JSON.parse(json);
    if (!hex(data.main) || !hex(data.strip)) return null;
    return mineList([{ ...data, id: "x" }])[0];
  } catch {
    return null;
  }
}
