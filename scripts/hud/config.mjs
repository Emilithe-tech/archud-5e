/**
 * ArcHUD's settings window. Sections down the left: This computer (Theme, Layout, Show, Rolls, Keys), the GM's own
 * (Automation, Game settings, Actions). Every section but Theme is the rows of the menu beside the
 * swords button. Theme: the whole HUD drawn in the theme's colours, search and New theme, then every theme A–Z in three
 * breaks (Custom, ArcVeil Themes, Class Themes; see themeGroups); Import sits in the footer in place of Reset. Hovering
 * a card previews it, a click puts it on, ⋯ gives Use · Duplicate · Export, Edit opens your own in the editor.
 * Right-click the swords to open it.
 */
import { MODULE_ID, number } from "./constants.mjs";
import { CHANGE_COSTS, CHANGE_KINDS, allChanges, changeRows, editDraft, includesText, newDraft, removeChange, saveStoredDraft, storedDraft } from "./custom-actions.mjs";
import { bindingFromEvent, keyPage, resetKey, resetKeys, setKey } from "./keys.mjs";
import { openOrder } from "./order-window.mjs";
import { ROW_CLICK, changedField, isOn, rowChange, rowClick, rowDragStart, rowDrop, rowInput, sectionRows, setOn } from "./power.mjs";
import {
  BASE_KEYS, CARD_KINDS, ELEMENT_KEYS, PANELS, SHEET_PARTS, SIZE_MAX, SIZE_MIN, SIZE_STEP, TEXT_COLOURS, TEXT_KINDS, THEME_CATEGORIES,
  allThemes, cleanColors, cleanType, currentThemeId, elementValues, exportCode, importCode, mineList, themeById, themeGroups, typeValues
} from "./themes.mjs";

export const WINDOW_TEMPLATE = `modules/${MODULE_ID}/templates/settings/window.hbs`;
export const WINDOW_PARTIALS = ["row", "theme", "action-edit"].map(name => `modules/${MODULE_ID}/templates/settings/${name}.hbs`);
const L = key => globalThis.game?.i18n?.localize?.(key) ?? key;
const S = key => L(`ARCHUD.Settings.${key}`);
const T = key => L(`ARCHUD.Settings.Theme.${key}`);
const ICONS = { theme: "fa-palette", display: "fa-display", keys: "fa-keyboard", auto: "fa-gears", game: "fa-dice-d20", actions: "fa-diamond" };
// Keys is called Hotkeys
const TITLES = { theme: "Nav.theme", display: "Nav.display", keys: "Keys", auto: "Nav.auto", game: "Nav.game", actions: "Nav.actions" };
const HEX = /^#[0-9a-f]{6}$/i;
/** Every colour the editor sets: the four a theme always had (by their new names), Text's all-text colour and the rest one by one. */
const COLOUR_KEYS = [...Object.keys(BASE_KEYS), "tall", ...ELEMENT_KEYS];
/** Text's settings as the editor counts them: t:<all|kind>:<size|font|bold|italic>. */
const TYPE_KEYS = ["all", ...Object.keys(TEXT_KINDS)].flatMap(kind => ["size", "font", "bold", "italic"].map(prop => `t:${kind}:${prop}`));

/** The character the HUD is about, for My class. */
function heroActor() {
  const game = globalThis.game;
  return game?.arcHud?.hud?.actor ?? game?.user?.character ?? globalThis.canvas?.tokens?.controlled?.[0]?.actor ?? null;
}
const fontStack = (font, fallback) => (font ? `"${String(font).replace(/["\\]/g, "")}", ${fallback}` : fallback);

/** A theme's parts as CSS variables for the preview and the cards. */
export function previewOf(theme) {
  const p = theme.parts;
  const own = theme.own ?? {};
  // Left side, Footer color, Trim and Text always; the other colours only when set (the drawing's fallbacks do the rest)
  const values = elementValues(theme);
  const type = typeValues(own.type);
  // the colours that are set, and the text colours Text's Color row gives the kinds without their own
  const colors = Object.entries({ ...Object.fromEntries(TEXT_COLOURS.filter(key => key !== "text" && values.tall.set).map(key => [key, values[key].value])),
    ...cleanColors(own.colors) }).map(([key, value]) => `--k-${key}: ${value}`);
  const style = [`--k-left: ${p.main}`, `--k-foot: ${p.strip}`, `--k-trim: ${own.trim || p.trim}`, `--k-text: ${values.text.value}`, ...colors,
    `--tp-display: ${fontStack(type.titles.font, "'Modesto Condensed', Georgia, serif")}`, `--tp-body: ${fontStack(type.rules.font, "'Roboto Slab', Georgia, serif")}`].join("; ");
  const panel = own.panel || p.panel;
  return { name: theme.name, style, dark: panel === "dark", plain: panel === "plain" };
}

/** Fonts Foundry knows, the HUD's own first. */
export function fontChoices() {
  let names = [];
  try { names = Object.keys(globalThis.foundry?.applications?.settings?.menus?.FontConfig?.getAvailableFontChoices?.() ?? {}); } catch { names = []; }
  if (!names.length) names = Object.keys(globalThis.CONFIG?.fontDefinitions ?? {});
  const own = ["Modesto Condensed", "Roboto", "Roboto Condensed", "Roboto Slab"];
  return [...own, ...[...new Set(names)].filter(name => !own.includes(name)).sort((a, b) => a.localeCompare(b))];
}

/** Every part of one of your themes back to its default (Sheet's main and strip; trim, text, each colour and the text settings unset; parchment). */
export const MINE_DEFAULTS = Object.freeze({ main: SHEET_PARTS.main, strip: SHEET_PARTS.strip, trim: "", text: "", panel: "parchment", colors: {}, type: {} });
export async function resetMine(id) {
  if (!mineList().some(entry => entry.id === id)) return;
  await updateMine(id, { ...MINE_DEFAULTS });
}

/* ---------- the colour picker ---------- */

/** "#rrggbb" → { h 0–360, s 0–1, v 0–1 }. */
export function hexToHsv(hex) {
  const n = parseInt(String(hex).replace("#", ""), 16) || 0;
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(c => c / 255);
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: Math.round(((h * 60) + 360) % 360), s: max ? d / max : 0, v: max };
}
/** { h, s, v } → "#rrggbb". */
export function hsvToHex({ h = 0, s = 0, v = 0 } = {}) {
  const f = k => { const x = (k + h / 60) % 6; return v - v * s * Math.max(0, Math.min(x, 4 - x, 1)); };
  return `#${[f(5), f(3), f(1)].map(c => Math.round(c * 255).toString(16).padStart(2, "0")).join("")}`;
}
/** What the picker draws for a colour; keeps the hue it was dragged to when the colour is a grey (it has none of its own). */
function pickerOf(hex, held) {
  const hsv = held && hsvToHex(held) === hex.toLowerCase() ? held : hexToHsv(hex);
  return { h: hsv.h, s: hsv.s, v: hsv.v, sx: +(hsv.s * 100).toFixed(1), vy: +((1 - hsv.v) * 100).toFixed(1), hx: +(hsv.h / 3.6).toFixed(1) };
}


/** Where a colour goes, drawn as a little HUD with that part lit (tabs, buttons and card kinds show their own icon instead). */
const SHAPES = { pl: [0, 3, 5, 12.4], pr: [25, 3, 5, 12.4], turn: [5.6, 4.7, 4.8, 1.7], ls: [5.6, 6.9, 4.8, 8.5], mid: [11, 6.9, 8, 8.5], rs: [19.6, 6.9, 4.8, 8.5], foot: [0, 16.1, 30, 3.2] };
const LIT = {
  left: ["ls"], right: ["rs"], turn: ["turn"], panel: ["mid"], hl: [[11.7, 7.7, 3.2, 0.9]], end: [[15.9, 7.5, 2.5, 1.4]], cards: [[11.7, 10, 6.6, 4.6]],
  foot: ["foot"], act: [[0.6, 16.8, 3.4, 1.9]], rx: [[4.4, 16.8, 1.5, 1.9]], move: [[6.4, 16.8, 3.2, 1.9]], tabs: [[10.6, 16.8, 9, 1.9]],
  tabon: [[11.8, 16.8, 1.6, 1.9]], btn: [[20.4, 16.8, 9, 1.9]], labels: [[6.2, 8.4, 2.6, 0.7], [6.2, 11.6, 2.6, 0.7], [20.2, 8.4, 2.6, 0.7]],
  text: [[6.2, 9.6, 3.6, 1.1], [6.2, 12.8, 3.6, 1.1], [20.2, 9.6, 3.6, 1.1]], ftext: [[0.7, 17.1, 0.9, 1.2], [4.5, 17.1, 0.9, 1.2], [8.2, 17.1, 1.1, 1.2]],
  names: [[0.5, 12.6, 4, 1.6], [25.5, 12.6, 4, 1.6]], frame: "frame", trim: "trim"
};
export function whereIcon(keys) {
  const lits = [keys].flat().map(key => LIT[key] ?? []);
  const named = new Set(lits.filter(Array.isArray).flat().filter(name => typeof name === "string"));
  const shapes = Object.entries(SHAPES).map(([name, [x, y, w, h]]) => {
    const stroke = lits.includes("trim") || (lits.includes("frame") && (name === "pl" || name === "pr"));
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="0.6" fill="${named.has(name) ? "#f2c14e" : "rgba(233,215,161,0.13)"}"${stroke ? ' stroke="#f2c14e" stroke-width="0.7"' : ""}/>`;
  });
  const marks = lits.filter(Array.isArray).flat().filter(Array.isArray).map(([x, y, w, h]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="0.3" fill="#f2c14e"/>`);
  return `<svg class="acf-wh" viewBox="-0.5 2.5 31 17.5" width="38" height="22" aria-hidden="true">${shapes.join("")}${marks.join("")}</svg>`;
}
const TAB_ICONS = { all: "fa-layer-group", favorites: "fa-star", saved: "fa-bookmark", basic: "fa-person-walking", strikes: "fa-hand-fist", spells: "fa-wand-magic-sparkles", feats: "fa-medal", skills: "fa-dice-d20", proficiencies: "fa-graduation-cap", items: "fa-flask", macros: "fa-terminal" };
const BUTTON_ICONS = { held: "fa-hand", plan: "fa-list-check", history: "fa-clock-rotate-left", target: "fa-crosshairs", chat: "fa-comments", recall: "fa-brain", scan: "fa-satellite-dish", minimize: "fa-minus" };
const CARD_ICONS = { strike: "fa-hand-fist", action: "fa-diamond", reaction: "fa-rotate-left", spell: "fa-wand-magic-sparkles", skill: "fa-dice-d20", item: "fa-flask" };
function iconOf(key) {
  const fa = name => `<i class="fa-solid ${name} acf-fi"></i>`;
  if (key.startsWith("tab-")) return fa(TAB_ICONS[key.slice(4)]);
  if (key.startsWith("btn-")) return fa(BUTTON_ICONS[key.slice(4)]);
  if (key.startsWith("card-")) return fa(CARD_ICONS[key.slice(5)]);
  return whereIcon(key);
}
/** A colour's name. */
function nameOf(key) {
  if (key.startsWith("tab-")) return T(`Tab.${key.slice(4)}`);
  if (key.startsWith("btn-")) return T(`Btn.${key.slice(4)}`);
  if (key.startsWith("card-")) return T(`Card.${key.slice(5)}`);
  return T(`El.${key}`);
}
const tipOf = key => (key.startsWith("tab-") || key.startsWith("btn-") || key.startsWith("card-") ? "" : T(`Tip.${key}`));

/**
 * What a row lights in the preview (data-focus): the colour, the ones that follow it while they aren't set (Left side lights Right
 * side, the Turn tab … until they have their own), and the selected tab when it's drawn in this colour.
 */
function focusOf(keys, values) {
  const out = new Set();
  const add = key => {
    if (out.has(key)) return;
    out.add(key);
    for (const other of ["text", ...ELEMENT_KEYS]) {
      const follows = values[other].follows === "dark" ? "foot" : values[other].follows;
      if (follows === key && !values[other].set) add(other);
    }
  };
  keys.forEach(add);
  if (out.has(values["tab-favorites"].set ? "tab-favorites" : "tabon")) out.add("favon");
  return [...out].join(" ");
}
const groupLabel = group => T(`Group.${group}`);

/*
 * --------- unsaved changes: the editor works on a copy of the theme and nothing reaches the HUD until Save ----------.
 */

/** A theme of your own as the editor holds it: everything Save writes. */
export function draftOf(own) {
  return { name: own.name, main: own.main, strip: own.strip, trim: own.trim || "", text: own.text || "", panel: own.panel || "parchment",
    colors: cleanColors(own.colors), type: cleanType(own.type) };
}
const SETTING_KEYS = [...COLOUR_KEYS, "panel", ...TYPE_KEYS];
function storedOf(entry, key) {
  if (BASE_KEYS[key]) return entry[BASE_KEYS[key]] || "";
  if (key === "panel") return entry.panel || "parchment";
  if (key === "tall") return entry.type?.all?.color || "";
  if (key.startsWith("t:")) { const [, kind, prop] = key.split(":"); return String(entry.type?.[kind]?.[prop] ?? ""); }
  return entry.colors?.[key] || "";
}
/** The colours, text settings and panel a draft has changed from the saved theme. */
export function unsavedKeys(saved, draft) {
  return draft ? SETTING_KEYS.filter(key => storedOf(saved, key) !== storedOf(draft, key)) : [];
}
/** The draft being edited, if it's for this theme. */
const draftFor = (state, id) => (state.draft?.id === id ? state.draft.data : null);

/** A kind of text's sample for the icon column, in the face it's drawn with. */
const SAMPLES = { titles: ["Aa", "700 16px/1"], labels: ["Aa", "600 12px/1", "small-caps"], numbers: ["21", "700 14px/1"], body: ["Aa", "500 14px/1"], rules: ["Aa", "400 15px/1"] };
function sampleOf(kind, value) {
  const [text, font, variant] = SAMPLES[kind];
  const face = `"${String(value.face).replace(/["\\<>]/g, "")}", ${kind === "rules" || kind === "titles" ? "serif" : "sans-serif"}`;
  const style = `font: ${value.italic ? "italic " : ""}${value.bold ? font.replace(/^\d{3}/, "700") : font} ${face}${variant ? `; font-variant: ${variant}` : ""}`;
  return `<span class="acf-smp" style="${style.replace(/"/g, "&quot;")}">${text}</span>`;
}
const PROP_ICONS = { size: "fa-text-height", font: "fa-font", color: "fa-palette" };

/**
 * The editor for one of your own themes: the categories down the left (Text, then the theme's colours with their
 * swatch, then Cards), the picked one's rows beside them, every row on the same four columns (arrow · icon · name ·
 * control).
 */
export function editorContext(state, mine = mineList()) {
  const saved = mine.find(entry => entry.id === state.editing);
  if (!saved) return null;
  const draft = draftFor(state, saved.id) ?? draftOf(saved);
  const own = mineList([{ ...draft, id: saved.id }])[0];
  const working = mine.map(entry => (entry.id === saved.id ? own : entry));
  const theme = themeById(`mine:${own.id}`, { mine: working });
  const values = elementValues(theme);
  const type = typeValues(own.type);
  const all = own.type?.all ?? {};
  const unsaved = new Set(unsavedKeys(saved, draftFor(state, saved.id)));
  const open = new Set(state.open ?? []);
  const part = COLOUR_KEYS.includes(state.part) || state.part === "panel" ? state.part : null;
  const picking = COLOUR_KEYS.includes(state.picking) ? state.picking : null;
  const changedOf = key => unsaved.has(key);
  const keysOfRow = row => (typeof row === "string" ? [row] : row.prop ? (row.prop === "color" ? [row.lead, ...row.items] : TYPE_KEYS.filter(key => key.endsWith(`:${row.prop}`)
    || (row.prop === "font" && /:(bold|italic)$/.test(key)))) : [row.lead, ...row.items]);
  const keysOfCat = cat => [...(cat.lead ? [cat.lead] : []), ...cat.rows.flatMap(keysOfRow)];
  const colourRow = (key, extra = {}) => {
    const v = values[key];
    const isOpen = key === picking;
    const follows = v.follows === "dark" ? "foot" : v.follows;
    return { kind: "colour", key, pickable: true, label: extra.label ?? nameOf(key), sub: extra.sub ?? "", tip: tipOf(key), icon: extra.icon ?? iconOf(key),
      value: v.value, set: v.set, changed: extra.changed ?? changedOf(key), on: key === part, lead: Boolean(extra.lead), guide: Boolean(extra.guide),
      arrow: extra.arrow ?? null, open: isOpen, hsv: isOpen ? pickerOf(v.value, state.held?.part === key ? state.held : null) : null,
      follows: !v.set && follows ? T("Follows").replace("{name}", follows === "tall" ? T("Prop.color") : follows === "left" || follows === "foot" || follows === "trim" ? T(`Lead.${follows}`) : nameOf(follows)) : "",
      focus: focusOf([key], values) };
  };
  const sizeRow = (kind, extra = {}) => {
    const value = kind === "all" ? all.size ?? 100 : type[kind].size;
    return { kind: "size", tkind: kind, value, down: value > SIZE_MIN, up: value < SIZE_MAX, focus: "", ...extra };
  };
  const fontRow = (kind, extra = {}) => {
    const fonts = fontChoices();
    const current = kind === "all" ? all.font ?? "" : own.type?.[kind]?.font ?? "";
    // the first option is what it uses without its own: Mixed while the kinds differ, or the face it follows, by name
    const faces = new Set(Object.values(type).map(value => value.face));
    const first = kind === "all" ? (faces.size > 1 ? T("Mixed") : [...faces][0]) : all.font || TEXT_KINDS[kind];
    const list = [...(current && !fonts.includes(current) ? [...fonts, current] : fonts)].filter(value => value !== first || value === current);
    const bold = kind === "all" ? Boolean(all.bold) : type[kind].bold, italic = kind === "all" ? Boolean(all.italic) : type[kind].italic;
    return { kind: "font", tkind: kind, bold, italic, focus: "",
      options: [{ value: "", label: first, on: !current }, ...list.map(value => ({ value, label: value, on: current === value }))], ...extra };
  };
  const rowsOf = cat => {
    const rows = [];
    if (cat.lead) rows.push(colourRow(cat.lead, { lead: true, label: T(`Lead.${cat.lead}`), sub: T(`LeadSub.${cat.lead}`), icon: whereIcon(keysOfCat(cat)) }));
    for (const row of cat.rows) {
      if (row === "panel") {
        rows.push({ kind: "panel", key: "panel", pickable: true, label: T("El.panel"), tip: T("Tip.panel"), icon: whereIcon("panel"), changed: changedOf("panel"),
          on: part === "panel", focus: "panel", options: PANELS.map(value => ({ value, label: T(`Panel.${value}`), on: own.panel === value })) });
        continue;
      }
      if (typeof row === "string") { rows.push(colourRow(row)); continue; }
      const group = row.prop ? `t-${row.prop}` : row.group;
      const isOpen = open.has(group);
      const changed = keysOfRow(row).some(changedOf);
      const arrow = { group, open: isOpen };
      const icon = row.prop ? `<i class="fa-solid ${PROP_ICONS[row.prop]} acf-pi"></i>` : whereIcon(row.group);
      const label = row.prop ? T(`Prop.${row.prop}`) : T(`Group.${row.group}`);
      if (row.prop === "size") rows.push(sizeRow("all", { label, icon, arrow, changed, prop: true }));
      else if (row.prop === "font") rows.push(fontRow("all", { label, icon, arrow, changed, prop: true }));
      else rows.push(colourRow(row.lead, { label, icon, arrow, changed, prop: Boolean(row.prop) }));
      if (!isOpen) continue;
      if (row.prop === "size" || row.prop === "font") {
        for (const kind of Object.keys(TEXT_KINDS)) {
          const extra = { label: T(`Kind.${kind}`), icon: sampleOf(kind, type[kind]), guide: true };
          if (row.prop === "size") rows.push(sizeRow(kind, { ...extra, changed: changedOf(`t:${kind}:size`) }));
          else rows.push(fontRow(kind, { ...extra, changed: ["font", "bold", "italic"].some(prop => changedOf(`t:${kind}:${prop}`)) }));
        }
      } else rows.push(...row.items.map(key => colourRow(key, { guide: true })));
    }
    for (const row of rows) row[`is${row.kind[0].toUpperCase()}${row.kind.slice(1)}`] = true;
    return rows;
  };
  const markOf = cat => (cat.id === "text" ? { aa: true } : cat.lead ? { swatch: values[cat.lead].value } : { stack: Object.keys(CARD_KINDS).slice(0, 3).map(kind => values[`card-${kind}`].value) });
  const cats = THEME_CATEGORIES.map(cat => ({ id: cat.id, label: T(`Cat.${cat.id}`), changed: keysOfCat(cat).filter(changedOf).length, ...markOf(cat),
    focus: focusOf(keysOfCat(cat).filter(key => COLOUR_KEYS.includes(key)), values) + (cat.id === "cards" ? " panel" : "") }));
  const catId = THEME_CATEGORIES.some(cat => cat.id === state.cat) ? state.cat : "text";
  for (const cat of cats) cat.on = cat.id === catId;
  const cat = THEME_CATEGORIES.find(entry => entry.id === catId);
  const rows = rowsOf(cat);
  const picked = rows.find(row => row.key === part && row.pickable);
  return {
    id: own.id, themeId: theme.id, name: draft.name, cats, rows, title: T(`Cat.${cat.id}`), picking, part, menu: Boolean(state.edMenu),
    // the preview shows the draft; Save and Discard only do something while there's a change (the name counts, but isn't in a category)
    preview: previewOf(theme), dirty: unsaved.size > 0 || draft.name !== saved.name,
    focus: picked?.focus ?? (part && !picked ? focusOf([part].filter(key => COLOUR_KEYS.includes(key)), values) : "")
  };
}

/** Text's settings, changed on a draft: Size a step up or down, a font, Bold or Italic, for all text or one kind. A kind that ends up
 *  the same as what it would follow anyway lets go of its own. */
export function setType(draft, kind, prop, value) {
  const type = cleanType(draft.type);
  const entry = { ...(type[kind] ?? {}) };
  const base = kind === "all" ? { size: 100, font: "", bold: false, italic: false }
    : { size: type.all?.size ?? 100, font: type.all?.font ?? "", bold: Boolean(type.all?.bold), italic: Boolean(type.all?.italic) };
  if (value === undefined || value === null || value === "" || value === base[prop]) delete entry[prop]; else entry[prop] = value;
  draft.type = cleanType({ ...type, [kind]: entry });
  return draft.type;
}

/** The Theme page: the preview, the tools, the rows of cards (or the editor). */
export function themePage(state = {}, actor = heroActor()) {
  const mine = mineList();
  const current = currentThemeId();
  const entries = allThemes({ actor, mine, current });
  const query = String(state.query ?? "");
  const previews = new Map();
  const groups = themeGroups(entries, { query }).map(group => ({
    ...group,
    items: group.items.map(entry => {
      const pv = previews.get(entry.id) ?? previews.set(entry.id, previewOf(themeById(entry.id, { actor, mine }))).get(entry.id);
      return { ...entry, preview: pv.style, dark: pv.dark, menu: state.menuFor === `${group.id}:${entry.id}`, group: group.id };
    })
  }));
  const editor = state.editing ? editorContext(state, mine) : null;
  return {
    query, searching: Boolean(query.trim()), found: new Set(groups.flatMap(group => group.items.map(item => item.id))).size,
    groups, preview: editor ? editor.preview : previewOf(themeById(current, { actor, mine })), editor, editing: Boolean(editor)
  };
}

/** Pages that became part of another. */
const OLD_SECTIONS = { layout: "display", show: "display", rolls: "display", economy: "auto", dying: "auto", gmhere: "game", intel: "game" };

/** Everything the window shows. */
export function configContext(state = {}, { gm = Boolean(globalThis.game?.user?.isGM), actor = heroActor() } = {}) {
  const rows = sectionRows({ gm, combo: state.combo ?? null });
  // Two groups: the player's settings, then the Game Master's. The player's are Theme, Display and Hotkeys; the Game
  // Master's are Automation and Game settings.
  const groups = [
    { label: S("Group.player"), items: ["theme", "display", "keys"] },
    ...(gm ? [{ label: S("Group.gm"), gm: true, items: ["auto", "game", "actions"] }] : [])
  ];
  const ids = groups.flatMap(group => group.items);
  const wanted = OLD_SECTIONS[state.section] ?? state.section;
  const section = ids.includes(wanted) ? wanted : "theme";
  const nav = groups.map(group => ({ ...group, items: group.items.map(id => ({ id, label: S(TITLES[id]), icon: ICONS[id], on: id === section })) }));
  const page = {
    id: section, title: S(TITLES[section]), gm: groups.find(group => group.items.includes(section))?.gm ?? false,
    rows: rows[section] ?? null, keys: section === "keys" ? keyPage({ waiting: state.keyWait ?? null }) : null,
    theme: section === "theme" ? themePage(state, actor) : null,
    actions: section === "actions" ? actionsPage(state) : null,
    // Theme has no Reset: Import takes its place in the footer while the list shows. Hotkeys' Reset puts back every
    // key. Actions' changes are removed one at a time.
    canReset: !["theme", "actions"].includes(section), canImport: section === "theme" && !state.editing,
    // While editing, the footer's left button puts every part of the theme back to its default.
    canResetTheme: section === "theme" && Boolean(state.editing && mineList().some(entry => entry.id === state.editing))
  };
  // while editing, Discard and Save take Close's place (the window's × still closes it)
  page.themeDirty = Boolean(page.theme?.editor?.dirty);
  return { on: isOn(), gm, nav, page };
}

/* ---------- Actions: the GM's changes to what actions cost and include ---------- */

const AX = key => L(`ARCHUD.ActionHud.Activity.${key}`);
const axKindLabel = kind => (["dash", "disengage", "dodge"].includes(kind) ? L(`ARCHUD.ActionHud.Standard.${kind}`) : AX(`Kind.${kind}`));
const axCost = cost => (CHANGE_COSTS.includes(String(cost)) ? L(`ARCHUD.ActionHud.DnD.Cost.${cost}`) : S("Actions.AsWritten"));
const playerCharacters = () => {
  const actors = globalThis.game?.actors;
  const list = actors?.contents ?? (typeof actors?.[Symbol.iterator] === "function" ? [...actors] : []);
  return list.filter(actor => actor?.type === "character" && actor.hasPlayerOwner);
};

/** The editor's fields for a draft: its name (a new one), costs, attacks, who for, and each part. */
function axEditor(draft) {
  const whom = [{ value: "all", label: AX("Everyone"), on: draft.for === "all" },
    ...playerCharacters().map(actor => ({ value: actor.id, label: actor.name, on: draft.for === "self" && draft.actorId === actor.id }))];
  if (draft.for === "self" && !whom.some(option => option.on)) whom.push({ value: draft.actorId, label: draft.actorName || draft.actorId, on: true });
  const kinds = row => [...new Set([...CHANGE_KINDS, row.kind])].map(kind => ({ value: kind, on: kind === row.kind, label: axKindLabel(kind) }));
  return {
    fresh: Boolean(draft.fresh), name: draft.name,
    costs: [{ value: "", label: S("Actions.AsWritten"), on: !CHANGE_COSTS.includes(draft.cost) }, ...CHANGE_COSTS.map(value => ({ value, label: axCost(value), on: draft.cost === value }))],
    attacks: number(draft.attacks), whom,
    asRead: !Array.isArray(draft.includes),
    includes: (draft.includes ?? []).map((row, index) => ({ index, count: number(row.count, 1), counted: ["action", "bonus"].includes(row.kind), kinds: kinds(row) })),
    canSave: Boolean(String(draft.name ?? "").trim())
  };
}

/** The Actions page: every change, one row each; the one being edited opens under its row, a new one under the list. */
export function actionsPage(state = {}) {
  const draft = state.axDraft ?? null;
  const rows = changeRows().map(({ key, actorId, slug, change }) => {
    const open = Boolean(draft && !draft.fresh && draft.key === key);
    return {
      key, name: change.name || slug, whom: actorId ? change.actorName || actorId : AX("Everyone"), cost: axCost(change.cost),
      includes: !Array.isArray(change.includes) ? S("Actions.AsWritten") : change.includes.length ? includesText(change.includes, axKindLabel) : S("Actions.Nothing"),
      dim: !Array.isArray(change.includes) || !change.includes.length, open, editor: open ? axEditor(draft) : null
    };
  });
  return { rows, fresh: draft?.fresh ? axEditor(draft) : null, adding: Boolean(draft?.fresh) };
}

/* ---------- saving ---------- */

async function save(key, value) { await game.settings.set(MODULE_ID, key, value); }
export async function useTheme(id) { await save("theme", id); }
const newId = () => globalThis.foundry?.utils?.randomID?.(12) ?? Math.random().toString(36).slice(2, 14);
/** A copy of any theme as one of your own; returns its id. */
export async function duplicateTheme(id, { name = null } = {}) {
  const mine = mineList();
  const theme = themeById(id, { actor: heroActor(), mine });
  const own = theme.own ?? {};
  const copy = { id: newId(), name: (name ?? `${theme.name} ${T("Copy")}`).slice(0, 40), main: theme.parts.main, strip: theme.parts.strip,
    trim: own.trim || "", text: own.text || "", panel: own.panel || "parchment", colors: cleanColors(own.colors), type: cleanType(own.type) };
  await save("customThemes", [...mine, copy]);
  return copy.id;
}
export async function updateMine(id, patch) {
  const mine = mineList().map(entry => (entry.id === id ? { ...entry, ...patch } : entry));
  await save("customThemes", mine);
}
export async function deleteMine(id) {
  await save("customThemes", mineList().filter(entry => entry.id !== id));
  if (currentThemeId() === `mine:${id}`) await save("theme", "sheet");
}
/** The settings a section's Reset puts back. */
export async function resetSection(section) {
  if (section === "theme") return save("theme", "sheet");
  if (section === "keys") return resetKeys();
  const rows = sectionRows({ gm: Boolean(globalThis.game?.user?.isGM) })[section] ?? [];
  for (const row of rows) {
    const config = globalThis.game?.settings?.settings?.get?.(`${MODULE_ID}.${row.key}`);
    if (config && "default" in config) await save(row.key, config.default);
  }
}

/* ---------- the window ---------- */

/** How long the pointer rests on a row before its description shows. */
export const TIP_DELAY = 5000;

let WindowClass = null;
let instance = null;

/** The window's class, made the first time it's needed (Foundry's application classes exist by then). */
export function configClass() {
  if (WindowClass) return WindowClass;
  const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
  const act = fn => async function (event, target) { await fn.call(this, event, target); };
  WindowClass = class ArcConfig extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
      id: "archud-config", tag: "section", classes: ["archud-config"],
      window: { title: "ArcHUD", icon: "fa-solid fa-swords", resizable: true },
      position: { width: 1000, height: 700 },
      actions: {
        section: act(async function (event, target) {
          if (!(await this.#leave())) return;
          Object.assign(this.state, { section: target.dataset.section, editing: null, menuFor: null, query: "", picking: null, edMenu: false, combo: null, keyWait: null, axDraft: null });
          return this.render();
        }),
        // Actions: the pen opens a change's editor under its row (again, closes it); Add an action, a new one.
        axEdit: act(function (event, target) {
          const key = target.dataset.key;
          this.state.axDraft = this.state.axDraft?.key === key && !this.state.axDraft.fresh ? null : storedDraft(key, allChanges()[key]);
          return this.render();
        }),
        axNew: act(function () { this.state.axDraft = this.state.axDraft?.fresh ? null : newDraft(); return this.render(); }),
        axCancel: act(function () { this.state.axDraft = null; return this.render(); }),
        axSave: act(async function () {
          const draft = this.state.axDraft;
          if (!draft || !String(draft.name ?? "").trim()) return;
          if (await saveStoredDraft(draft)) this.state.axDraft = null;
          return this.render();
        }),
        axStep: act(function (event, target) {
          const draft = this.state.axDraft;
          if (!draft) return;
          const index = Number(target.dataset.index ?? -1);
          const current = target.dataset.field === "attacks" ? draft.attacks : draft.includes?.[index]?.count;
          this.state.axDraft = editDraft(draft, { field: target.dataset.field, index, value: (Number(current) || 0) + (Number(target.dataset.step) || 0) });
          return this.render();
        }),
        axAdd: act(function () { if (this.state.axDraft) this.state.axDraft = editDraft(this.state.axDraft, { field: "add" }); return this.render(); }),
        axRemove: act(function (event, target) {
          if (this.state.axDraft) this.state.axDraft = editDraft(this.state.axDraft, { field: "remove", index: Number(target.dataset.index) });
          return this.render();
        }),
        // × on a row, and the editor's Reset: the action goes back to what its text says, once the GM says so.
        axDelete: act(async function (event, target) {
          const key = target.dataset.key ?? this.state.axDraft?.key;
          const change = key ? allChanges()[key] : null;
          if (!change) return;
          const [, actorId] = key.split("@");
          const name = foundry.utils.escapeHTML?.(change.name || key) ?? key;
          const whom = foundry.utils.escapeHTML?.(actorId ? change.actorName || actorId : AX("Everyone")) ?? "";
          const ok = await this.#ask(() => foundry.applications.api.DialogV2.confirm({ window: { title: S("Actions.RemoveTitle") }, content: `<p>${S("Actions.RemoveAsk").replace("{name}", name).replace("{whom}", whom)}</p>` }));
          if (!ok) return;
          await removeChange(key);
          if (this.state.axDraft?.key === key) this.state.axDraft = null;
          return this.render();
        }),
        // Save and close: settings are kept as they change; a theme being edited is saved first.
        closeConfig: act(async function () {
          if (this.state.editing && this.state.draft) await this.#save();
          return this.close();
        }),
        // Game settings' Change order opens the reveal order's own window.
        orderOpen: act(function () { openOrder(); }),
        // Hotkeys: click a key's box, then press the new key; Clear leaves it with none, Cancel keeps the old one.
        keySet: act(function (event, target) {
          this.state.keyWait = this.state.keyWait === target.dataset.key ? null : target.dataset.key;
          return this.render();
        }),
        keyClear: act(async function () {
          const action = this.state.keyWait;
          this.state.keyWait = null;
          if (action) await setKey(action, null);
          return this.render();
        }),
        keyCancel: act(function () { this.state.keyWait = null; return this.render(); }),
        keyReset: act(async function (event, target) {
          this.state.keyWait = null;
          await resetKey(target.dataset.key);
          return this.render();
        }),
        // Display: a size box's arrow opens its list (Fit to screen and percents; for the composer, percents with their pixels)
        comboOpen: act(function (event, target) {
          this.state.combo = this.state.combo === target.dataset.combo ? null : target.dataset.combo;
          return this.render();
        }),
        resetSection: act(async function () {
          const ok = await this.#ask(() => foundry.applications.api.DialogV2.confirm({ window: { title: S("ResetTitle") }, content: `<p>${S("ResetAsk")}</p>` }));
          if (!ok) return;
          await resetSection(this.state.section);
          this.state.editing = null;
          return this.render();
        }),
        themeUse: act(async function (event, target) { this.state.menuFor = null; await useTheme(target.closest("[data-theme]").dataset.theme); return this.render(); }),
        themeMenu: act(function (event, target) {
          const key = `${target.dataset.group}:${target.closest("[data-theme]").dataset.theme}`;
          this.state.menuFor = this.state.menuFor === key ? null : key;
          return this.render();
        }),
        // Duplicate: from a card's ⋯ the copy joins Custom and the list stays; from the editor's ⋯ the copy opens.
        themeDup: act(async function (event, target) {
          if (!(await this.#leave())) return;
          const id = await duplicateTheme(target.closest("[data-theme]").dataset.theme);
          if (target.closest("[data-theme-card]")) Object.assign(this.state, { menuFor: null });
          else Object.assign(this.state, { editing: id, menuFor: null, part: null, picking: null, held: null, edMenu: false, open: [], draft: null });
          return this.render();
        }),
        themeNew: act(async function () {
          const id = await duplicateTheme(currentThemeId(), { name: T("NewTheme") });
          Object.assign(this.state, { editing: id, menuFor: null, part: null, picking: null, held: null, edMenu: false, open: [], draft: null });
          return this.render();
        }),
        // Edit: your own theme opens; any other (Sheet, Dark, a class) can't change, so a copy of it opens.
        themeEdit: act(async function (event, target) {
          const theme = target.closest("[data-theme]").dataset.theme;
          const id = theme.startsWith("mine:") ? theme.replace(/^mine:/, "") : await duplicateTheme(theme);
          Object.assign(this.state, { editing: id, menuFor: null, part: null, picking: null, held: null, edMenu: false, open: [], draft: null });
          return this.render();
        }),
        themeBack: act(async function () {
          if (!(await this.#leave())) return;
          Object.assign(this.state, { editing: null, picking: null, part: null, edMenu: false });
          return this.render();
        }),
        // unsaved changes: Save writes them (the HUD changes then), Discard puts the theme back as it was saved
        themeSave: act(async function () { await this.#save(); return this.render(); }),
        themeDiscard: act(function () { Object.assign(this.state, { draft: null, picking: null, held: null }); return this.render(); }),
        // The editor: a category, a row opening to each of its colours or kinds of text, the ⋯ menu.
        themeCat: act(function (event, target) { Object.assign(this.state, { cat: target.dataset.cat, picking: null, part: null }); return this.render(); }),
        themeGroup: act(function (event, target) {
          const open = new Set(this.state.open ?? []);
          const group = target.dataset.group;
          if (open.has(group)) open.delete(group); else open.add(group);
          Object.assign(this.state, { open: [...open], picking: null });
          return this.render();
        }),
        themeEdMenu: act(function () { this.state.edMenu = !this.state.edMenu; return this.render(); }),
        // Text: Size a step at a time, Bold and Italic on or off, for all text (data-kind="all") or one kind
        themeSize: act(function (event, target) {
          const draft = this.#draft();
          if (!draft) return;
          const kind = target.dataset.kind;
          const now = kind === "all" ? draft.type?.all?.size ?? 100 : typeValues(draft.type)[kind]?.size ?? 100;
          setType(draft, kind, "size", Math.min(SIZE_MAX, Math.max(SIZE_MIN, now + Number(target.dataset.step) * SIZE_STEP)));
          return this.render();
        }),
        themeStyle: act(function (event, target) {
          const draft = this.#draft();
          if (!draft) return;
          const { kind, style } = target.dataset;
          const now = kind === "all" ? Boolean(draft.type?.all?.[style]) : Boolean(typeValues(draft.type)[kind]?.[style]);
          setType(draft, kind, style, !now);
          return this.render();
        }),
        themePickOpen: act(function (event, target) {
          const part = target.dataset.part;
          Object.assign(this.state, { picking: this.state.picking === part ? null : part, part, held: null });
          return this.render();
        }),
        themeDelete: act(async function (event, target) {
          const id = target.closest("[data-theme]").dataset.theme.replace(/^mine:/, "");
          const own = mineList().find(entry => entry.id === id);
          if (!own) return;
          const ok = await this.#ask(() => foundry.applications.api.DialogV2.confirm({ window: { title: T("DeleteTitle") }, content: `<p>${foundry.utils.escapeHTML?.(own.name) ?? own.name}</p>` }));
          if (!ok) return;
          await deleteMine(id);
          Object.assign(this.state, { editing: null, menuFor: null, edMenu: false, draft: null });
          return this.render();
        }),
        themeExport: act(async function (event, target) {
          const id = target.closest("[data-theme]").dataset.theme;
          const code = exportCode(themeById(id, { actor: heroActor() }));
          Object.assign(this.state, { menuFor: null, edMenu: false });
          try { await (game.clipboard?.copyPlainText?.(code) ?? navigator.clipboard.writeText(code)); ui.notifications?.info?.(T("Copied")); }
          catch { await foundry.applications.api.DialogV2.prompt({ window: { title: T("Export") }, content: `<textarea readonly rows="4" style="width:100%">${code}</textarea>` }); }
          return this.render();
        }),
        themeImport: act(async function () {
          const text = await this.#ask(() => foundry.applications.api.DialogV2.prompt({
            window: { title: T("Import") }, content: `<textarea name="code" rows="4" style="width:100%" placeholder="archud-theme:…"></textarea>`,
            ok: { label: T("Import"), callback: (event, button) => button.form.elements.code.value }
          }).catch(() => null));
          if (!text) return;
          const theme = importCode(text);
          if (!theme) return ui.notifications?.warn?.(T("BadCode"));
          const { id: _x, ...parts } = theme;
          const id = newId();
          await save("customThemes", [...mineList(), { ...parts, id }]);
          Object.assign(this.state, { editing: id, part: null, picking: null, held: null, edMenu: false, open: [], draft: null });
          return this.render();
        }),
        // Reset to default changes the draft (nothing is saved until Save, so Discard undoes it)
        themeResetAll: act(function () {
          const draft = this.#draft();
          if (!draft) return;
          Object.assign(draft, { ...MINE_DEFAULTS, colors: {}, type: {}, name: draft.name });
          Object.assign(this.state, { picking: null, held: null });
          return this.render();
        }),
        themePartClear: act(async function (event, target) { await this.#setPart(target.dataset.part, ""); return this.render(); })
      }
    };
    static PARTS = { main: { template: WINDOW_TEMPLATE, scrollable: [".acf-page", ".acf-rows"] } };
    state = { section: "theme", combo: null, keyWait: null, editing: null, query: "", menuFor: null, cat: "text", part: null, picking: null, held: null, edMenu: false, open: [], draft: null, axDraft: null };
    #typing = null;
    #tipTimer = null;
    #keysOff = null;
    #tipRow = null;
    #asking = false;

    /** The draft of the theme being edited (made from the saved theme the first time something changes). */
    #draft() {
      const saved = mineList().find(entry => entry.id === this.state.editing);
      if (!saved) return null;
      if (this.state.draft?.id !== saved.id) this.state.draft = { id: saved.id, data: draftOf(saved) };
      return this.state.draft.data;
    }
    /** One question at a time: a second click while a dialog is open doesn't stack another (it reads as "no"). */
    async #ask(question) {
      if (this.#asking) return null;
      this.#asking = true;
      try { return await question(); } finally { this.#asking = false; }
    }
    /** Is there anything to save? */
    #dirty() {
      const saved = mineList().find(entry => entry.id === this.state.editing);
      const draft = saved ? draftFor(this.state, saved.id) : null;
      return Boolean(draft && (unsavedKeys(saved, draft).length || draft.name !== saved.name));
    }
    async #save() {
      const draft = this.state.draft;
      if (!draft || !this.#dirty()) return;
      await updateMine(draft.id, { ...draft.data, colors: cleanColors(draft.data.colors), type: cleanType(draft.data.type) });
      Object.assign(this.state, { draft: null, held: null });
    }
    /** Leaving the editor with unsaved changes asks first: Save, Discard or stay. True when it's fine to go. */
    async #leave() {
      if (!this.state.editing || !this.#dirty()) { this.state.draft = null; return true; }
      const name = foundry.utils.escapeHTML?.(this.#draft().name) ?? this.#draft().name;
      const choice = await this.#ask(() => foundry.applications.api.DialogV2.wait({
        window: { title: T("UnsavedTitle") }, content: `<p>${T("UnsavedAsk").replace("{name}", name)}</p>`, rejectClose: false,
        buttons: [{ action: "save", label: T("Save"), default: true }, { action: "discard", label: T("Discard") }, { action: "stay", label: T("KeepEditing") }]
      }).catch(() => null));
      if (choice === "save") { await this.#save(); return true; }
      if (choice === "discard") { this.state.draft = null; return true; }
      return false;
    }
    /** Closing the window with unsaved changes asks too. */
    async close(options = {}) {
      if (!options.force && this.rendered && !(await this.#leave())) return this;
      this.state.keyWait = null;
      this.#keysOff?.();
      this.#keysOff = null;
      return super.close(options);
    }

    /** Change one colour of the theme being edited ("" puts it back: Main and Footer color to the sheet's own, the rest to following). */
    async #setPart(key, value) {
      const draft = this.#draft();
      if (!draft || !COLOUR_KEYS.includes(key)) return;
      if (key === "tall") { const type = cleanType(draft.type); draft.type = cleanType({ ...type, all: { ...(type.all ?? {}), color: value } }); return; }
      const field = BASE_KEYS[key];
      if (field) { draft[field] = value || (field === "main" || field === "strip" ? SHEET_PARTS[field] : ""); return; }
      const colors = { ...draft.colors };
      if (value) colors[key] = value; else delete colors[key];
      draft.colors = colors;
    }

    /** Pick a colour row (or none): the preview dims everything else. No re-draw, so a colour box's picker can still open. */
    #pickPart(part) {
      this.state.part = part;
      this.element.querySelectorAll("[data-part-row]").forEach(row => row.classList.toggle("on", row.dataset.partRow === part));
      this.#focus(this.#pickedFocus());
    }
    /** What the picked row lights (its data-focus-row). */
    #pickedFocus() {
      const part = this.state.part;
      return part ? this.element.querySelector(`[data-part-row="${part}"]`)?.dataset.focusRow ?? "" : "";
    }
    #focus(list) {
      const preview = this.element.querySelector("[data-theme-preview]");
      if (!preview) return;
      if (list) preview.dataset.focus = list; else delete preview.dataset.focus;
    }

    async _prepareContext() { return configContext(this.state); }

    /** Draw a colour the picker is being dragged to: the picker, the row, and the preview (saved when the drag ends). */
    #paintPicker(pop, held) {
      const hex = hsvToHex(held);
      const row = pop.closest("[data-part-row]");
      pop.querySelector("[data-cp-sv]").style.backgroundColor = `hsl(${held.h} 100% 50%)`;
      Object.assign(pop.querySelector("[data-cp-svdot]").style, { left: `${held.s * 100}%`, top: `${(1 - held.v) * 100}%` });
      pop.querySelector("[data-cp-huedot]").style.left = `${held.h / 3.6}%`;
      const field = pop.querySelector("[data-part-hex]");
      if (field) field.value = hex;
      const box = row?.querySelector("[data-action=themePickOpen]");
      if (box) box.style.background = hex;
      this.element.querySelector("[data-theme-preview]")?.style.setProperty(`--k-${held.part}`, hex);
      return hex;
    }

    _onRender(context, options) {
      super._onRender(context, options);
      // a picker that would run past the bottom of the page opens upward
      const pop = this.element.querySelector("[data-cpop]");
      const page = pop?.closest(".acf-rows, .acf-page");
      if (pop && page && pop.getBoundingClientRect().bottom > page.getBoundingClientRect().bottom) pop.classList.add("up");
      if (this.state.focusSearch) {
        const input = this.element.querySelector("[data-theme-search]");
        if (input) { input.focus(); input.setSelectionRange?.(input.value.length, input.value.length); }
        this.state.focusSearch = false;
      }
    }

    _onFirstRender(context, options) {
      super._onFirstRender?.(context, options);
      const root = this.element;
      // A hotkey waiting for its key takes the next key pressed anywhere, before Foundry's own keybindings see it (Esc too: it can be a
      // hotkey). Shift, Ctrl and Alt alone keep it waiting. A click anywhere but its box, Clear or Cancel keeps the old key.
      const onKey = async event => {
        const action = this.state.keyWait;
        if (!action || !this.rendered) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const binding = bindingFromEvent(event);
        if (!binding || event.repeat) return;
        this.state.keyWait = null;
        await setKey(action, binding);
        this.render();
      };
      const onDown = event => {
        if (!this.state.keyWait || event.target.closest?.("[data-key-box]")) return;
        this.state.keyWait = null;
        this.render();
      };
      window.addEventListener("keydown", onKey, true);
      document.addEventListener("pointerdown", onDown, true);
      this.#keysOff = () => { window.removeEventListener("keydown", onKey, true); document.removeEventListener("pointerdown", onDown, true); };
      root.addEventListener("click", async event => {
        // a size's list closes on a pick, or a click anywhere else
        if (this.state.combo && (event.target.closest("[data-combo-list]") || !event.target.closest("[data-combo-box]"))) this.state.combo = null;
        if (this.state.menuFor && !event.target.closest("[data-card-menu], [data-action=themeMenu]")) { this.state.menuFor = null; this.render(); }
        if (this.state.edMenu && !event.target.closest("[data-card-menu], [data-action=themeEdMenu]")) { this.state.edMenu = false; this.render(); }
        if (this.state.picking && !event.target.closest("[data-cpop], [data-action=themePickOpen]")) { Object.assign(this.state, { picking: null, held: null }); this.render(); }
        if (event.target.closest("[data-action]")) return;
        const done = await rowClick(event.target.closest(ROW_CLICK));
        if (done) this.render();
      });
      root.addEventListener("input", event => {
        // A new change's name: kept as it's typed, so a click on Save right after isn't lost to a redraw.
        if (event.target.matches?.("[data-ax=name]") && this.state.axDraft) {
          this.state.axDraft = { ...this.state.axDraft, name: event.target.value.slice(0, 60) };
          root.querySelector("[data-action=axSave]")?.toggleAttribute("disabled", !event.target.value.trim());
          return;
        }
        rowInput(event);
        const search = event.target.closest("[data-theme-search]");
        if (search) {
          clearTimeout(this.#typing);
          this.#typing = setTimeout(() => { Object.assign(this.state, { query: search.value, focusSearch: true, menuFor: null }); this.render(); }, 160);
          return;
        }

      });
      root.addEventListener("change", async event => {
        const field = event.target;
        if (field.matches("[data-theme-name]")) { const draft = this.#draft(); if (draft) draft.name = field.value.trim().slice(0, 40) || T("Untitled"); return this.render(); }
        if (field.matches("[data-part-hex]")) {
          const value = field.value.trim().startsWith("#") ? field.value.trim() : `#${field.value.trim()}`;
          if (HEX.test(value)) await this.#setPart(field.dataset.partHex, value.toLowerCase());
          return this.render();
        }
        if (field.matches("[data-type-font]")) { const draft = this.#draft(); if (draft) setType(draft, field.dataset.typeFont, "font", field.value); return this.render(); }
        if (field.matches("[data-panel]")) { const draft = this.#draft(); if (draft) draft.panel = PANELS.includes(field.value) ? field.value : "parchment"; return this.render(); }
        // Actions: a change's name (a new one), cost, who for, and each part's kind and when
        if (field.matches("[data-ax]") && this.state.axDraft) {
          const draft = this.state.axDraft;
          const box = field.dataset.ax;
          if (box === "name") { this.state.axDraft = { ...draft, name: field.value.trim().slice(0, 60) }; return; }
          if (box === "for") {
            const actor = field.value === "all" ? null : globalThis.game?.actors?.get?.(field.value);
            this.state.axDraft = actor ? { ...draft, for: "self", actorId: actor.id, actorName: actor.name } : field.value === "all" ? { ...draft, for: "all" } : draft;
          } else this.state.axDraft = editDraft(draft, { field: box, index: Number(field.dataset.index ?? -1), value: field.value });
          return this.render();
        }
        // A typed size: saved, or put back to what it was when it doesn't read as a size.
        if (await rowChange(changedField(field))) this.render();
      });
      root.addEventListener("keydown", event => {
        if (event.key === "Enter" && event.target.matches?.("[data-combo]")) { event.preventDefault(); event.target.blur(); return; }
        if (event.key !== "Escape") return;
        if (this.state.combo) { event.stopPropagation(); this.state.combo = null; this.render(); }
        else if (this.state.picking) { event.stopPropagation(); Object.assign(this.state, { picking: null, held: null }); this.render(); }
        else if (this.state.menuFor || this.state.edMenu) { event.stopPropagation(); Object.assign(this.state, { menuFor: null, edMenu: false }); this.render(); }
        else if (event.target.closest("[data-theme-search]") && this.state.query) { event.stopPropagation(); Object.assign(this.state, { query: "", focusSearch: true }); this.render(); }
      });
      // A row's description: no (i); hover anywhere on the row and after five seconds its description shows in
      // Foundry's tooltip beside the name. Leaving the row (or clicking it) calls it off.
      const tipOff = () => {
        clearTimeout(this.#tipTimer);
        this.#tipTimer = null;
        const shown = globalThis.game?.tooltip?.element;
        if (this.#tipRow && shown && this.#tipRow.contains(shown)) game.tooltip.deactivate();
        this.#tipRow = null;
      };
      root.addEventListener("pointerover", event => {
        const tipRow = event.target.closest?.("[data-tip]");
        if (!tipRow || tipRow === this.#tipRow) return;
        tipOff();
        this.#tipRow = tipRow;
        this.#tipTimer = setTimeout(() => {
          if (!tipRow.isConnected || this.#tipRow !== tipRow) return;
          game.tooltip?.activate?.(tipRow.querySelector(".lb") ?? tipRow, { text: tipRow.dataset.tip, direction: "RIGHT" });
        }, TIP_DELAY);
      });
      root.addEventListener("pointerout", event => {
        if (this.#tipRow && !this.#tipRow.contains(event.relatedTarget)) tipOff();
      });
      root.addEventListener("pointerdown", () => { if (this.#tipRow) tipOff(); }, true);
      // hovering a card previews it; leaving the cards puts the preview back
      root.addEventListener("pointerover", event => {
        const card = event.target.closest("[data-theme-card]");
        const preview = root.querySelector("[data-theme-preview]");
        if (!card || !preview) return;
        preview.dataset.back ??= preview.getAttribute("style") ?? "";
        preview.dataset.backName ??= preview.querySelector("[data-preview-name]")?.textContent ?? "";
        preview.dataset.wasDark ??= preview.classList.contains("dark") ? "1" : "0";
        preview.setAttribute("style", card.dataset.preview);
        preview.classList.toggle("dark", card.dataset.dark === "1");
        preview.classList.add("hover");
        const name = preview.querySelector("[data-preview-name]");
        if (name) name.textContent = card.dataset.name;
      });
      root.addEventListener("pointerout", event => {
        const from = event.target.closest?.("[data-theme-groups]");
        if (!from || from.contains(event.relatedTarget)) return;
        const preview = root.querySelector("[data-theme-preview]");
        if (!preview || preview.dataset.back === undefined) return;
        preview.setAttribute("style", preview.dataset.back);
        preview.classList.toggle("dark", preview.dataset.wasDark === "1");
        preview.classList.remove("hover");
        const name = preview.querySelector("[data-preview-name]");
        if (name) name.textContent = preview.dataset.backName;
        delete preview.dataset.back;
        delete preview.dataset.backName;
        delete preview.dataset.wasDark;
      });
      // Picking a colour row: click it to pick, click its name again to let go; its colour controls only ever pick.
      root.addEventListener("click", event => {
        const row = event.target.closest("[data-part-row]");
        if (!row || event.target.closest("[data-cpop]")) return;
        const key = row.dataset.partRow;
        this.#pickPart(this.state.part === key && !event.target.closest("input, button, select") ? null : key);
      });
      // Hovering any row of the editor dims what that part doesn't change; leaving the rows goes back to the picked part.
      root.addEventListener("pointerover", event => {
        const row = event.target.closest("[data-focus-row]");
        if (row) this.#focus(row.dataset.focusRow);
      });
      root.addEventListener("pointerout", event => {
        if (!event.target.closest?.("[data-focus-row]") || event.relatedTarget?.closest?.("[data-focus-row]")) return;
        this.#focus(this.#pickedFocus());
      });
      // The colour picker: drag in the square or along the hue bar; the colour shows live and is saved when the drag ends.
      root.addEventListener("pointerdown", event => {
        const area = event.target.closest("[data-cp-sv], [data-cp-hue]");
        if (!area || event.button !== 0) return;
        event.preventDefault();
        const pop = area.closest("[data-cpop]");
        const held = { part: pop.dataset.cpop, h: +pop.dataset.h, s: +pop.dataset.s, v: +pop.dataset.v };
        const hue = area.matches("[data-cp-hue]");
        const clamp = n => Math.min(1, Math.max(0, n));
        let hex = null;
        const move = e => {
          const r = area.getBoundingClientRect();
          const x = clamp((e.clientX - r.left) / r.width);
          if (hue) held.h = Math.round(x * 360) % 360;
          else Object.assign(held, { s: x, v: 1 - clamp((e.clientY - r.top) / r.height) });
          hex = this.#paintPicker(pop, held);
        };
        const up = async () => {
          area.removeEventListener("pointermove", move);
          area.removeEventListener("pointerup", up);
          area.removeEventListener("pointercancel", up);
          if (!hex) return;
          this.state.held = { ...held };
          await this.#setPart(held.part, hex);
          this.render();
        };
        area.setPointerCapture?.(event.pointerId);
        area.addEventListener("pointermove", move);
        area.addEventListener("pointerup", up);
        area.addEventListener("pointercancel", up);
        move(event);
      });
      root.addEventListener("dragstart", rowDragStart);
      root.addEventListener("dragover", event => { if (event.target.closest?.("[data-fact]")) event.preventDefault(); });
      root.addEventListener("drop", async event => { if (await rowDrop(event)) this.render(); });
    }
  };
  return WindowClass;
}

/** Open the window (on a section), or bring it forward. */
export function openConfig(section = null) {
  const Window = configClass();
  instance ??= new Window();
  if (section) Object.assign(instance.state, { section, editing: null, menuFor: null, query: "" });
  // Already open: bring it forward. Not yet open: Foundry puts a new window on top itself, and its element doesn't exist until the render finishes.
  if (instance.rendered) instance.bringToFront?.();
  instance.render({ force: true });
  return instance;
}

/** Re-draw the window if it's open (the On switch after a left-click on the swords). */
export function refreshConfig() {
  if (instance?.rendered) instance.render();
}
export function closeConfig() {
  return instance?.rendered ? instance.close() : null;
}

/** Foundry's Configure Settings gets a button for the window. */
export function registerConfigMenu() {
  const Window = configClass();
  class OpenArcConfig extends Window {
    render() { openConfig(); return this; }
  }
  game.settings.registerMenu(MODULE_ID, "config", {
    name: "ArcHUD", label: S("Open"), icon: "fa-solid fa-swords", type: OpenArcConfig, restricted: false
  });
}

export { isOn, setOn };
