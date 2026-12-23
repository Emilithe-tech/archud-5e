/**
 * A character's All tab: everything the character can do in one place. Its attacks, spells, features by what they take
 * of the turn, the actions anyone can take, and its items. Four layouts, picked per player in the module settings:
 *   rows    the GM's creature panel for a character: categories on the left, one row each, the picked row opens on its text
 *   chips   rows for what is the character's own; the actions anyone can take as chips
 *   cards   the cards of the other tabs in one scroll, a heading per kind
 *   detail  a compact list on the left, what the picked one does on the right
 * Rows, chips and detail are picks: pick one, read it, then the footer's button uses it. An attack rolls and its damage
 * follows a hit; something with nothing to choose is used straight away; anything with a choice to make (a spell's slot,
 * an area, saves) opens as its card does.
 */
import { setting } from "./constants.mjs";
import { ALL_CATS, allCatOf } from "./catalog.mjs";
import { conditionsView, endTurnButton, footerBlocks, safeRow } from "./creature.mjs";
import { cardView } from "./projection.mjs";

const L = key => globalThis.game?.i18n?.localize?.(key) ?? key;
const F = (key, data) => globalThis.game?.i18n?.format?.(key, data) ?? key;
const A = key => `ARCHUD.ActionHud.All.${key}`;
const C = key => `ARCHUD.ActionHud.Creature.${key}`;
const D = key => `ARCHUD.ActionHud.DnD.${key}`;

export const ALL_LAYOUTS = Object.freeze(["rows", "chips", "cards", "detail"]);
export const allLayout = () => {
  const layout = String(setting("playerAllLayout", "rows"));
  return ALL_LAYOUTS.includes(layout) ? layout : "rows";
};

const INDEX = Object.freeze([
  { id: "all", icon: "fa-solid fa-layer-group" },
  { id: "strikes", icon: "fa-solid fa-hand-fist" },
  { id: "spells", icon: "fa-solid fa-wand-magic-sparkles" },
  { id: "actions", icon: "fa-solid fa-bolt" },
  { id: "bonus", icon: "fa-solid fa-angles-right" },
  { id: "reactions", icon: "fa-solid fa-rotate-left" },
  "hr",
  { id: "basic", icon: "fa-solid fa-person-running" },
  { id: "items", icon: "fa-solid fa-flask" },
  "hr",
  { id: "conditions", icon: "fa-solid fa-hourglass-half" }
]);

/** The character's actions the All tab lists, by category, what can be used now first. */
function rowsByCat(actor, hud) {
  const rows = Object.fromEntries(ALL_CATS.map(cat => [cat, []]));
  for (const action of hud.actions ?? []) {
    const cat = allCatOf(action);
    if (cat) rows[cat].push({ ...safeRow(actor, action, hud), cat });
  }
  const rank = row => (row.waiting ? 2 : row.partOf ? 0 : 1);
  for (const cat of ALL_CATS) rows[cat] = rows[cat].map((row, index) => ({ row, index })).sort((a, b) => rank(a.row) - rank(b.row) || a.index - b.index).map(entry => entry.row);
  return rows;
}

const chipOf = (row, picked) => ({ id: row.id, name: row.name, num: row.num, atk: row.atk, cost: row.glyph?.actions ? null : row.glyph, on: row.id === picked?.id, off: row.waiting, tip: row.blocked || row.effect, search: row.search });

/**
 * Everything the rows, chips and detail layouts show, in the creature panel's context shape (the same template draws it).
 * `state.cat` is the picked category, `state.pick` the picked row.
 */
export function playerAllContext(actor, state, hud, { layout = "rows" } = {}) {
  const rows = rowsByCat(actor, hud);
  const conditions = conditionsView(actor, hud);
  const counts = Object.fromEntries(ALL_CATS.map(cat => [cat, rows[cat].length]));
  counts.all = ALL_CATS.reduce((sum, cat) => sum + counts[cat], 0);
  counts.conditions = conditions.rows.length;
  const entries = INDEX.filter(entry => entry === "hr" || !["spells", "bonus", "reactions"].includes(entry.id) || counts[entry.id]);
  const ids = entries.filter(entry => entry !== "hr").map(entry => entry.id);
  const cat = ids.includes(state.cat) ? state.cat : "all";
  const index = entries.map(entry => entry === "hr" ? { hr: true } : {
    ...entry, label: L(A(`Cat.${entry.id}`)), count: counts[entry.id] ?? 0, hasCount: true, on: entry.id === cat, none: !counts[entry.id] && entry.id !== "all"
  });
  const all = ALL_CATS.flatMap(key => rows[key]);
  const picked = all.find(row => row.id === state.pick) ?? null;
  const cats = cat === "all" ? ALL_CATS.filter(key => rows[key].length) : ALL_CATS.includes(cat) ? [cat] : [];
  const decorate = [];
  const view = row => {
    const copy = { ...row, on: row.id === picked?.id };
    if (copy.on) decorate.push(copy);
    return copy;
  };
  const section = key => ({ key, label: L(A(`Cat.${key}`)), rows: rows[key].map(view), sub: cat === "all" });

  let sections = [];
  if (layout === "chips") {
    sections = cats.filter(key => key !== "basic").map(section);
    if (cats.includes("basic") && rows.basic.length) {
      const line = { key: "basic", label: L(A("Cat.basic")), mod: "", chips: rows.basic.map(row => chipOf(row, picked)) };
      line.picked = line.chips.some(chip => chip.on);
      if (line.picked) decorate.push(line);
      sections.push({ key: "standard", label: L(A("Cat.basic")), rows: [], lines: [line], sub: cat === "all" });
    }
  } else if (layout !== "detail") sections = cats.map(section);

  // list + detail: a compact list on the left, the picked one on the right
  let detail = null;
  if (layout === "detail") {
    const item = row => ({ id: row.id, name: row.name, cost: row.glyph, num: row.num || (row.dc ? row.roll : ""), atk: row.atk, on: row.id === picked?.id, off: row.waiting, search: row.search, tip: row.blocked || "" });
    let pick = null;
    if (picked) {
      pick = { id: picked.id, name: picked.name, cost: picked.glyph, traits: picked.traits, parts: [],
        roll: picked.num || picked.dc ? { value: picked.num || picked.roll, label: picked.kind === "strike" ? L(C("Col.roll")) : picked.skillLabel || picked.rollTip, atk: picked.atk } : null,
        damage: picked.damage, range: picked.range ? `${picked.range} ${picked.rangeUnit}` : "", uses: picked.rch, blocked: picked.blocked };
      decorate.push(pick);
    }
    detail = {
      filters: index.filter(entry => !entry.hr && entry.id !== "conditions"),
      groups: cats.map(key => ({ key, label: L(A(`Cat.${key}`)), items: rows[key].map(item), sub: cat === "all" })),
      pick, conditions: cat === "conditions" || conditions.rows.length ? { count: conditions.rows.length, on: cat === "conditions" } : null
    };
  }

  // The footer: the turn, then one split button for the pick.
  let go = null;
  if (picked) {
    const strike = picked.kind === "strike";
    const verb = !picked.direct ? L(A("Open")) : strike ? L(D("AttackVerb")) : L(C("Use"));
    const reason = picked.direct && picked.waiting ? picked.blocked : "";
    const what = strike ? [picked.name, picked.roll, picked.damage.map(part => `${part.plus ? "+ " : ""}${part.formula} ${part.type}`.trim()).join(" ")].filter(Boolean).join(" ") : picked.effect;
    go = { verb, name: picked.name, id: picked.id, disabled: Boolean(reason), tip: reason || picked.partOf || what || picked.name,
      icon: !picked.direct ? "fa-solid fa-up-right-from-square" : strike || picked.num ? "fa-solid fa-dice-d20" : "fa-solid fa-bolt" };
  }
  go = endTurnButton(hud, go) ?? go;
  const menu = [
    { id: "open", label: L(A("Menu.open")), icon: "fa-solid fa-sliders", disabled: !picked },
    { id: "damage", label: L(C("Menu.damage")), icon: "fa-solid fa-burst", disabled: picked?.kind !== "strike" },
    { id: "critical", label: L(C("Menu.critical")), icon: "fa-solid fa-burst", disabled: picked?.kind !== "strike" },
    { id: "endTurn", label: L(C("Menu.endTurn")), icon: "fa-solid fa-flag-checkered", disabled: !hud.turn?.canEnd }
  ];
  const footer = { ...footerBlocks(hud, conditions), go, suggestion: null, menu, menuOpen: Boolean(state.menuOpen), menuTip: menu.filter(entry => !entry.disabled).map(entry => entry.label).join(", ") || L(C("Menu.title")) };

  const showConditions = cat === "conditions" || (cat === "all" && layout !== "detail" && conditions.rows.length > 0);
  return {
    player: true, layout, cls: `av-${layout}`,
    header: { name: L(A("Title")), sub: F(A("Sub"), { name: actor.name, count: counts.all }) },
    searchLabel: F(A("Search"), { name: actor.name }), colLast: L(A("Uses")),
    cat, index, sections, columns: sections.some(entry => entry.rows.length > 0), query: state.query ?? "",
    conditions: showConditions ? conditions : null, intel: null, notes: null, stats: null, defenses: null, inventory: null,
    isAll: cat === "all", detail, footer, picked: picked?.id ?? "", rowsById: Object.fromEntries(all.map(row => [row.id, row])), decorate
  };
}

/** The cards layout: the cards of the other tabs in one scroll, a heading per kind, what can be used now first. */
export function allCardsContext(actor, state, hud) {
  const sections = ALL_CATS.map(cat => {
    const views = (hud.actions ?? []).filter(action => allCatOf(action) === cat).map(action => {
      try {
        return { ...cardView(actor, action, 0, hud.rawEconomy), pinned: hud.preferences?.pins?.includes?.(action.id) ?? false, search: action.name.toLowerCase() };
      } catch {
        return { id: action.id, name: action.name, icon: "fa-solid fa-circle-question", kind: "action", kindLabel: "ARCHUD.ActionHud.Kinds.action", hotkey: "", cost: {}, detail: null, disabled: true, reason: L("ARCHUD.ActionHud.Cards.Unreadable") };
      }
    });
    return { key: cat, label: L(A(`Cat.${cat}`)), count: views.length, cards: [...views.filter(card => !card.disabled), ...views.filter(card => card.disabled)] };
  }).filter(section => section.count);
  return { sections, query: state.query ?? "", searchLabel: F(A("SearchShort"), { name: actor.name }), count: sections.reduce((sum, section) => sum + section.count, 0) };
}

