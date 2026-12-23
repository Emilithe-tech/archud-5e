/**
 * The GM's creature panel: the rail's first tab is "All" instead of Favorites for a creature, and the middle column opens
 * to a panel with the creature's name on top, a category index on the left (Attacks, Actions, Bonus actions, Reactions,
 * Legendary, Spells, Traits, Conditions, then Intel, Notes, Stats, Defenses, Inventory), a list on the right and a footer
 * with the turn and one split button. Rows are picks, not buttons: pick a row, then roll it from the footer. With
 * nothing picked the button suggests the attack that should do the most damage against the target.
 *
 * The same rows make a character's All tab (all.mjs).
 */
import { SAVE_KEYS, number } from "./constants.mjs";
import { evaluateActionAvailability, spellWarning } from "./availability.mjs";
import { allCatOf } from "./catalog.mjs";
import { conditionWords, itemText, pageText, rulesBlocks, strikeDamageParts } from "./composers.mjs";
import { creditFor, creditsOpen } from "./economy.mjs";
import {
  abilityLabel, abilityModifier, abilityShort, activeConditions, actorLevel, allConditions, armorClass, attributesOf, concentration, config, configLabel, crText,
  creatureTypeLabel, damageIcon, damageLabel, defenses, gridUnits, hitPoints, initiativeModifier, kindOf, legendary, list, passivePerception, resolved, saveModifier, speeds
} from "./dnd5e.mjs";
import { activityAt, attackMode, findActivity, studyDC } from "./execution.mjs";
import { readableLine } from "./rules-text.mjs";
import { areaOf, damageText, saveOf } from "./outcomes.mjs";
import { costOf, strikeBonus } from "./projection.mjs";
import { rulePage, standardAction, studySkill } from "./standard.mjs";
import { creatureKey, factText, falseHitPoints, iwrSlug, knownFacts, knownLies, partyKey, revealMode } from "./target-intel.mjs";
import { attacksLeft, classLine } from "./party.mjs";

const L = key => globalThis.game?.i18n?.localize?.(key) ?? key;
const F = (key, data) => globalThis.game?.i18n?.format?.(key, data) ?? key;
const C = key => `ARCHUD.ActionHud.Creature.${key}`;
const D = key => `ARCHUD.ActionHud.DnD.${key}`;
const signed = value => (number(value) >= 0 ? `+${number(value)}` : `−${Math.abs(number(value))}`);

export const CREATURE_CATS = Object.freeze([
  { id: "all", icon: "fa-solid fa-layer-group" },
  { id: "strikes", icon: "fa-solid fa-hand-fist" },
  { id: "actions", icon: "fa-solid fa-bolt" },
  { id: "bonus", icon: "fa-solid fa-angles-right", optional: true },
  { id: "reactions", icon: "fa-solid fa-rotate-left", optional: true },
  { id: "legendary", icon: "fa-solid fa-crown", optional: true },
  { id: "spells", icon: "fa-solid fa-wand-magic-sparkles", optional: true },
  { id: "passives", icon: "fa-solid fa-infinity", optional: true },
  { id: "conditions", icon: "fa-solid fa-hourglass-half" },
  "hr",
  { id: "basic", icon: "fa-solid fa-person-running" },
  { id: "intel", icon: "fa-solid fa-brain" },
  { id: "notes", icon: "fa-solid fa-note-sticky" },
  "hr",
  { id: "stats", icon: "fa-solid fa-chart-simple" },
  { id: "defenses", icon: "fa-solid fa-shield-halved" },
  { id: "inventory", icon: "fa-solid fa-box-open" }
]);
const CAT_IDS = CREATURE_CATS.filter(cat => cat !== "hr").map(cat => cat.id);
const ROW_CATS = Object.freeze(["strikes", "actions", "bonus", "reactions", "legendary", "spells", "passives", "basic"]);
// The All page leaves out what every creature can do (Dash, Dodge…): it has its own category.
const ALL_ROWS = ROW_CATS.filter(cat => cat !== "basic");

/** The creature panel is for creatures (NPCs); characters keep the card grid and Favorites. */
export const isCreature = actor => actor?.type === "npc";

/* ---------- text ---------- */

export const plainText = (html, item = null) => readableLine(html, item);
export const firstSentence = text => {
  const match = String(text ?? "").match(/^.*?[.!?](?=\s|$)/);
  return (match ? match[0] : String(text ?? "")).trim();
};

/* ---------- the damage to expect of an attack (the suggestion) ---------- */

/** Average of a damage formula like "2d6+4"; with diceOnly, of what a critical hit rolls again. */
export function averageOf(formula, { diceOnly = false } = {}) {
  let total = 0;
  const text = String(formula ?? "").replace(/\s+/g, "").replace(/−/g, "-");
  for (const [term, sign, count, sides, flat] of text.matchAll(/([+-]?)(?:(\d*)d(\d+)|(\d+))/g)) {
    if (!term || (diceOnly && !sides)) continue;
    const value = sides ? (Number(count || 1) * (Number(sides) + 1)) / 2 : Number(flat);
    total += sign === "-" ? -value : value;
  }
  return total;
}

/** Chances of a d20 + bonus against an Armor Class: a 1 always misses, a 20 (or lower with Improved Critical) crits. */
export function hitChances(bonus, ac, { critical = 20 } = {}) {
  let hit = 0, crit = 0;
  for (let die = 1; die <= 20; die++) {
    if (die >= critical) crit += 0.05;
    else if (die !== 1 && die + bonus >= ac) hit += 0.05;
  }
  return { hit, crit };
}

export function expectedDamage(bonus, ac, average, dice = 0) {
  if (!Number.isFinite(ac)) return average;
  const { hit, crit } = hitChances(bonus, ac);
  return hit * average + crit * (average + dice);
}

/* ---------- rows ---------- */

export const damageView = parts => parts.filter(part => part.formula).map((part, index) => ({
  formula: String(part.formula).replace(/\s+/g, "").replace(/-/g, "−"), plus: index > 0, img: damageIcon(part.type), icon: "", type: part.type ? damageLabel(part.type) : ""
}));

/** Reach for a melee attack, the range for one that shoots or is thrown. */
function rangeOf(item, activity) {
  const range = item?.type === "weapon" ? item.system?.range ?? {} : activity?.range ?? {};
  const value = number(range.value);
  if (value) return `${value}${number(range.long) ? `/${number(range.long)}` : ""}`;
  const reach = number(range.reach) || (item?.type === "weapon" ? 5 + (list(item.system?.properties).includes("rch") ? 5 : 0) : 0);
  return reach ? String(reach) : "";
}

/**
 * One thing the creature can do as a row: its roll or DC, damage, range, what is left of it, and what the chips, list and
 * detail layouts need besides. `direct` rows are used at once; the rest open their composer (a level, a save, an area).
 */
export function rowOf(actor, action, hud) {
  const economy = hud.rawEconomy ?? null;
  const availability = evaluateActionAvailability({ actor, action, selections: {} });
  const blocked = availability.available ? spellWarning(economy, action) : availability.reason;
  const cost = costOf(action, {}, { actor, economy });
  const credit = economy?.active && ["action", "bonus"].includes(action.cost?.type) ? creditFor(economy, action)?.credit ?? null : null;
  const { unit } = gridUnits();
  const row = {
    id: action.id, actionId: action.id, itemId: action.itemId ?? "", actionSlug: action.actionSlug ?? "", cat: action.cost?.type === "legendary" || action.cost?.type === "lair" ? "legendary" : allCatOf(action), name: action.name, kind: "open", direct: false,
    glyph: cost, cost, nameCost: null, roll: "", rollTip: "", num: "", atk: false, dc: false, mod: false, damage: [], effect: "", effectTip: "", range: "", rangeUnit: "", rch: null, traits: [],
    blocked, waiting: !availability.available, partOf: credit?.name ?? "", search: action.name.toLowerCase(), canUse: availability.available
  };
  if (action.frequency?.max) {
    const { value, max, recharge } = action.frequency;
    row.rch = recharge
      ? { on: value <= 0, icon: "fa-solid fa-rotate", label: recharge, tip: F(D(value > 0 ? "RechargeReadyTip" : "RechargeTip"), { roll: recharge }) }
      : { on: value <= 0, icon: value <= 0 ? "fa-solid fa-ban" : "", label: `${value}/${max}`, tip: F(C("UsesTip"), { value, max }) };
  }
  const found = action.itemId ? findActivity(actor, action) : null;
  if (action.kind === "strike") {
    const bonus = strikeBonus(actor, action);
    const item = found?.item ?? null;
    const mode = item?.type === "weapon" ? attackMode(item, found.activity) : "";
    const parts = found ? strikeDamageParts(found.activity, { mode }) : [{ formula: String(1 + (abilityModifier(actor, "str") ?? 0)), type: "bludgeoning" }];
    Object.assign(row, { kind: "strike", direct: action.ready !== false, roll: bonus, num: bonus, atk: true, isBonus: true, cost: null, nameCost: credit ? cost : null, damage: damageView(parts),
      range: rangeOf(item, found?.activity), rangeUnit: unit, bonus: number(String(bonus).replace("−", "-")),
      average: parts.reduce((sum, part) => sum + averageOf(part.formula), 0), dice: parts.reduce((sum, part) => sum + averageOf(part.formula, { diceOnly: true }), 0) });
    row.traits = list(item?.system?.properties).map(key => ({ label: configLabel("itemProperties", key), em: key === "fin" || key === "lgt" })).filter(trait => trait.label);
    if (action.ready === false) Object.assign(row, { range: "", rch: { on: true, icon: "fa-regular fa-hand", label: action.disabledReason, tip: action.disabledReason } });
    row.search = `${action.name} ${row.traits.map(trait => trait.label).join(" ")}`.toLowerCase();
    return row;
  }
  if (action.kind === "system-action") {
    const text = rulesLineOf(action.actionSlug);
    const slug = action.statistics?.length === 1 ? action.statistics[0] : action.contest?.roll ?? "";
    const mod = Number(actor?.system?.skills?.[slug]?.total);
    row.direct = !action.configurable && action.actionSlug !== "study";
    row.kind = row.direct ? "use" : "open";
    row.effect = firstSentence(text);
    row.effectTip = text;
    if (slug && Number.isFinite(mod)) {
      Object.assign(row, { skillLabel: configLabel("skills", slug), skillMod: mod, roll: signed(mod), num: signed(mod), mod: true, rollTip: configLabel("skills", slug), nameCost: cost, cost: null });
    }
    row.search = `${action.name} ${text}`.toLowerCase();
    return row;
  }
  const activity = found ? (action.kind === "spell" ? activityAt(actor, action, {}) : null) ?? resolved(found.activity) : null;
  const text = plainText(itemText(found?.item), found?.item);
  const save = saveOf(activity);
  const area = areaOf(activity);
  const damage = activity ? damageText(activity) : [];
  const hit = kindOf(activity) === "attack" ? String(activity.labels?.toHit ?? "").replace(/\s+/g, "").replace(/^-/, "−") : "";
  row.damage = damageView(damage);
  row.effect = damage.length ? "" : firstSentence(text);
  row.effectTip = text;
  if (save) Object.assign(row, { roll: F(C("Dc"), { dc: save.dc }), rollTip: `${save.abilities.map(abilityLabel).join(" / ")} DC ${save.dc}`, dc: true, cost: null, nameCost: cost });
  else if (hit) Object.assign(row, { roll: hit, num: hit, atk: true, cost: null, nameCost: cost });
  if (area) { row.range = String(area.size); row.rangeUnit = `${area.units} ${(configLabel("areaTargetTypes", area.type) || area.type).toLowerCase()}`; }
  else if (number(activity?.range?.value)) { row.range = String(number(activity.range.value)); row.rangeUnit = String(activity.range.units ?? unit); }
  // used at once when there is nothing to pick, place or resolve
  row.direct = Boolean(activity) && !save && !area && !damage.length && !hit && action.kind !== "spell" && !(action.effects?.oneOf?.length > 1);
  row.kind = row.direct ? "use" : "open";
  if (action.kind === "spell") {
    const option = action.castOptions?.find(entry => entry.usable) ?? action.castOptions?.[0];
    if (option?.uses && !row.rch) row.rch = { on: option.uses.value <= 0, label: `${option.uses.value}/${option.uses.max}`, tip: action.isCantrip ? "" : F(D("Slots"), { level: option.level, value: option.uses.value, max: option.uses.max }) };
    row.traits = [{ label: action.isCantrip ? L("ARCHUD.ActionHud.DnD.Cantrip") : F("ARCHUD.ActionHud.DnD.Rank", { rank: action.rank }), em: false }, ...(action.concentration ? [{ label: L(D("Concentration")), em: false }] : [])];
  } else if (action.kind === "consumable" && action.quantity > 1 && !row.rch) row.rch = { on: false, label: `×${action.quantity}`, tip: "" };
  if (action.multiattack) row.traits = [];
  row.search = `${action.name} ${text}`.toLowerCase();
  return row;
}

/** A standard action's rules text on one line. */
const rulesLineOf = slug => rulesBlocks(pageText(rulePage(standardAction(slug)?.ruleKey))).map(block => [block.label, block.parts?.map(part => part.text).join("")].filter(Boolean).join(" ")).filter(Boolean).join(" ");

export function safeRow(actor, action, hud) {
  try {
    return rowOf(actor, action, hud);
  } catch (error) {
    console.warn(`ArcHUD | Couldn't read ${action?.name}`, error);
    return { id: action.id, actionId: action.id, itemId: action.itemId ?? "", cat: allCatOf(action), name: action.name, kind: "open", direct: false, glyph: null, cost: null,
      damage: [], traits: [], effect: L("ARCHUD.ActionHud.Cards.Unreadable"), waiting: true, blocked: "", search: String(action.name).toLowerCase() };
  }
}

/** Features that only say how the creature works (Pack Tactics, Magic Resistance): read, or posted to chat. */
function passiveRows(actor, used) {
  return list(actor.items).filter(item => item?.type === "feat" && !used.has(item.id)).map(item => {
    const text = plainText(itemText(item), item);
    return { id: `passive:${item.id}`, actionId: "", itemId: item.id, actionSlug: "", cat: "passives", name: item.name, kind: "passive", direct: true, glyph: null, cost: null, nameCost: null, roll: "", rollTip: "",
      damage: [], effect: firstSentence(text), effectTip: text, range: "", rangeUnit: "", rch: null, traits: [], blocked: "", waiting: false, partOf: "", search: `${item.name} ${text}`.toLowerCase(), canUse: false };
  });
}

/* ---------- the other categories ---------- */

export function conditionsView(actor, hud) {
  const held = concentration(actor).map(entry => ({ id: entry.id, slug: "concentrating", name: entry.name, img: entry.img, value: null, label: entry.name, text: L(D("ConcentratingOn")), own: true, from: "" }));
  const rows = activeConditions(actor).map(condition => ({
    ...condition, label: condition.value ? `${condition.name} ${condition.value}` : condition.name, text: conditionWords(actor, condition), own: Boolean(condition.own || actor.effects?.get?.(condition.id)), from: ""
  }));
  const have = new Set(rows.map(row => row.slug).filter(Boolean));
  const choices = allConditions().filter(entry => !have.has(entry.slug) && entry.slug !== "concentrating").sort((a, b) => Number(b.condition) - Number(a.condition) || a.name.localeCompare(b.name));
  const notes = hud.rawEconomy?.notes ?? [];
  return { rows: [...held, ...rows], choices, canEdit: Boolean(actor.isOwner), turn: notes.length ? { notes } : null };
}

const FACT_ROWS = { defenses: ["ac", ...SAVE_KEYS], creature: ["hp", "vulnerabilities", "resistances", "immunities", "conditions"] };
const LISTS = new Set(["vulnerabilities", "resistances", "immunities", "conditions"]);

function intelView(actor) {
  const mode = revealMode();
  const known = new Set(knownFacts(partyKey(null), creatureKey(actor)));
  const shown = mode === "shown";
  const all = defenses(actor);
  const learned = fact => (all[fact] ?? []).some(entry => known.has(`${fact}:${iwrSlug(entry.label)}`) || known.has(`${fact}:${iwrSlug(entry.type)}`));
  const has = fact => shown || known.has(fact) || (LISTS.has(fact) && learned(fact));
  const hp = hitPoints(actor);
  // What the party was told for a false fact, shown beside the real value. Always shown has no false facts.
  const lies = shown ? {} : knownLies(partyKey(null), creatureKey(actor));
  const told = fact => {
    if (!known.has(fact) || !(fact in lies)) return "";
    if (fact !== "hp") return factText(fact, lies[fact]);
    const fake = falseHitPoints(hp, lies.hp);
    return `${fake.value}/${fake.max}`;
  };
  const value = fact => {
    if (fact === "ac") return { text: String(armorClass(actor) ?? "—") };
    if (SAVE_KEYS.includes(fact)) { const mod = saveModifier(actor, fact); return { text: mod === null ? "—" : signed(mod) }; }
    if (fact === "hp") return { text: `${hp.value}/${hp.max}`, bar: hp.max ? Math.round(hp.value / hp.max * 100) : 0 };
    const entries = all[fact] ?? [];
    return entries.length ? { tags: entries.map(entry => entry.label) } : { text: L(C("None")), word: true };
  };
  const label = fact => (SAVE_KEYS.includes(fact) ? F(D("SaveOf"), { ability: abilityLabel(fact) }) : L(C(`Fact.${fact}`)));
  const row = fact => ({ fact, label: label(fact), known: has(fact), lie: told(fact), ...value(fact) });
  const groups = Object.entries(FACT_ROWS).map(([key, facts]) => {
    const rows = facts.map(row);
    return { key, label: L(C(`Group.${key}`)), rows, count: `${rows.filter(entry => entry.known).length}/${rows.length}`, all: rows.every(entry => entry.known) };
  });
  const total = 1 + groups.reduce((sum, group) => sum + group.rows.length, 0);
  const count = (has("level") ? 1 : 0) + groups.reduce((sum, group) => sum + group.rows.filter(entry => entry.known).length, 0);
  const dc = studyDC(actor), skill = studySkill(actor);
  return { level: crText(actorLevel(actor)), levelKnown: has("level"), levelLie: told("level"), count: `${count}/${total}`, groups, recall: dc ? [{ label: configLabel("skills", skill) || L(D("Study")), dc }] : [], editable: Boolean(globalThis.game?.user?.isGM), mode, shown };
}

export function statsView(actor) {
  const attributes = attributesOf(actor);
  const senses = attributes.senses ?? {};
  const unit = String(senses.units ?? gridUnits().unit);
  const ranges = Object.entries(senses.ranges ?? {}).filter(([, value]) => number(value) > 0).map(([key, value]) => `${configLabel("senses", key) || key} ${number(value)} ${unit}`);
  const special = String(senses.special ?? "").split(";").map(text => text.trim()).filter(Boolean);
  const moves = Object.entries(speeds(actor)).map(([type, value]) => ({ label: configLabel("movementTypes", type) || type, value, unit: String(attributes.movement?.units ?? gridUnits().unit) }));
  const immobile = activeConditions(actor).find(condition => ["grappled", "restrained", "paralyzed", "petrified", "stunned", "unconscious"].includes(condition.slug));
  const skills = Object.entries(actor.system?.skills ?? {}).filter(([, skill]) => Number.isFinite(Number(skill?.total)))
    .map(([slug, skill]) => ({ slug, label: configLabel("skills", slug), mod: signed(skill.total), trained: number(skill.value ?? skill.prof?.multiplier) > 0 }))
    .sort((a, b) => Number(b.trained) - Number(a.trained) || a.label.localeCompare(b.label));
  const scores = Object.keys(config().abilities ?? {}).filter(key => actor.system?.abilities?.[key]).map(key => ({ label: abilityShort(key), mod: `${number(actor.system.abilities[key].value)} (${signed(abilityModifier(actor, key))})` }));
  const languages = actor.system?.traits?.languages?.labels ?? {};
  const init = initiativeModifier(actor);
  return {
    perception: String(passivePerception(actor) ?? "—"), initiative: init === null ? "—" : signed(init), senses: [...ranges, ...special],
    speeds: moves, immobile: immobile ? immobile.name : "", skills, attributes: scores,
    languages: [...list(languages.languages), ...list(languages.ranged)].map(entry => (typeof entry === "string" ? entry : entry?.label ?? "")).filter(Boolean)
  };
}

function defensesView(actor) {
  const hp = hitPoints(actor);
  const ac = armorClass(actor);
  const all = defenses(actor);
  const lead = legendary(actor);
  return {
    ac: ac === null ? "—" : String(ac), acNote: String(attributesOf(actor).ac?.label ?? "") || "",
    hp: { value: hp.value, max: hp.max, temp: hp.temp, percent: hp.max ? Math.round(hp.value / hp.max * 100) : 0 },
    saves: SAVE_KEYS.map(key => { const mod = saveModifier(actor, key); return { label: abilityShort(key), value: mod === null ? "—" : signed(mod) }; }),
    vulnerabilities: all.vulnerabilities.map(entry => entry.label), resistances: all.resistances.map(entry => entry.label), immunities: all.immunities.map(entry => entry.label), conditions: all.conditions.map(entry => entry.label),
    legendary: lead.resistances ? `${lead.resistances.value}/${lead.resistances.max}` : ""
  };
}

const CARRIED = new Set(["weapon", "equipment", "consumable", "tool", "loot", "container"]);
const inventoryView = actor => list(actor.items).filter(item => CARRIED.has(item?.type) && item.system?.type?.value !== "natural").map(item => {
  const quantity = number(item.system?.quantity, 1);
  return { id: item.id, name: item.name, img: item.img, quantity, qty: quantity > 1 };
});

function notesView(actor) {
  const biography = actor.system?.details?.biography ?? {};
  const pub = plainText(biography.public);
  const priv = plainText(biography.value);
  return { blurb: "", pub, priv, empty: !pub && !priv };
}

/* ---------- the panel ---------- */

function headerOf(actor) {
  const traits = [configLabel("actorSizes", actor.system?.traits?.size), creatureTypeLabel(actor)].filter(Boolean).join(" ");
  const alignment = String(actor.system?.details?.alignment ?? "");
  return { name: actor.name, sub: [classLine(actor), traits, alignment].filter(Boolean).join(" · ") };
}

/** Whether nothing of the turn is left to use: no action, no bonus action, no attacks already paid for. */
const turnSpent = economy => Boolean(economy?.active) && economy.actions <= 0 && economy.bonus <= 0 && !creditsOpen(economy);

/**
 * On your own turn with nothing left to use, the footer's button ends the turn instead of standing there faded. A pick
 * that can still be used (a reaction, something free) keeps its own button.
 */
export function endTurnButton(hud, go) {
  if (!hud.turn?.canEnd || !turnSpent(hud.rawEconomy) || (go && !go.disabled)) return null;
  return { end: true, verb: L(C("NoActions")), name: L("ARCHUD.ActionHud.Turn.End"), icon: "fa-solid fa-flag-checkered", disabled: false, tip: L("ARCHUD.ActionHud.Turn.End") };
}

/** The footer's left side: the turn as its glyphs, the attacks left of the action, the conditions. */
export function footerBlocks(hud, conditions) {
  const economy = hud.economy ?? null;
  const attacks = economy?.attacks ?? null;
  return {
    tokens: economy?.tokens ?? null, legendary: economy?.legendary ?? null, inCombat: Boolean(economy),
    attacks: attacks ? { left: attacks.left, max: attacks.max, name: attacks.name, pips: Array.from({ length: Math.min(8, attacks.max) }, (_, index) => ({ on: index < attacks.left })) } : null,
    conditions: conditions.rows.map(row => ({ id: row.id, img: row.img, value: row.value > 0 ? row.value : "", tip: row.text ? `${row.label}: ${firstSentence(row.text)}` : row.label })),
    blocks: Boolean(economy) || conditions.rows.length > 0
  };
}

/** The attack to suggest when nothing is picked: the most damage expected against the target (or, without one, on a hit). */
function suggestionOf(strikes, target, economy) {
  let usable = strikes.filter(row => row.canUse && row.average > 0);
  // in the middle of a Multiattack, one of the attacks it still holds
  if (attacksLeft(economy)) { const held = usable.filter(row => row.partOf); if (held.length) usable = held; }
  if (!usable.length) return null;
  const ac = target ? armorClass(target) : null;
  const known = Number.isFinite(ac);
  const ranked = usable.map(row => ({ row, expected: expectedDamage(row.bonus, known ? ac : NaN, row.average, row.dice), chance: known ? Math.round((hitChances(row.bonus, ac).hit + hitChances(row.bonus, ac).crit) * 100) : null })).sort((a, b) => b.expected - a.expected);
  const best = ranked[0];
  const lines = ranked.slice(0, 2).map(entry => known ? F(C("SuggestLine"), { name: entry.row.name, chance: entry.chance, damage: entry.expected.toFixed(1) }) : F(C("SuggestLineNoTarget"), { name: entry.row.name, damage: entry.row.average.toFixed(1) }));
  return { id: best.row.id, name: best.row.name, damage: `≈${Math.round(best.expected)}`, tip: lines.join(" · ") };
}

/**
 * Everything the creature panel shows. `state.cat` is the picked category, `state.pick` the picked row.
 * `hud` is the HUD context (turn, target) already built for this render.
 */
export function creatureContext(actor, state, hud) {
  if (!isCreature(actor)) return null;
  const rows = Object.fromEntries(ROW_CATS.map(cat => [cat, []]));
  const used = new Set();
  for (const action of hud.actions ?? []) {
    if (action.actorUuid || action.kind === "macro" || action.kind === "command") continue;
    if (action.itemId) used.add(action.itemId);
    const row = safeRow(actor, action, hud);
    const cat = row.cat === "items" ? "actions" : row.cat;
    if (rows[cat]) rows[cat].push({ ...row, cat });
  }
  rows.passives = passiveRows(actor, used);
  // the attacks a Multiattack still holds come first
  rows.strikes = [...rows.strikes.filter(row => row.partOf), ...rows.strikes.filter(row => !row.partOf)];
  rows.actions = [...rows.actions.filter(row => /^multiattack/i.test(row.name)), ...rows.actions.filter(row => !/^multiattack/i.test(row.name))];
  const conditions = conditionsView(actor, hud);
  const inventory = inventoryView(actor);
  const counts = { ...Object.fromEntries(ROW_CATS.map(cat => [cat, rows[cat].length])), conditions: conditions.rows.length, inventory: inventory.length };
  counts.all = ALL_ROWS.reduce((sum, cat) => sum + counts[cat], 0);
  const cat = CAT_IDS.includes(state.cat) ? state.cat : "all";
  const index = CREATURE_CATS.filter(entry => entry === "hr" || !entry.optional || counts[entry.id] || entry.id === cat).map(entry => entry === "hr" ? { hr: true } : {
    ...entry, label: L(C(`Cat.${entry.id}`)), count: counts[entry.id] ?? null, hasCount: entry.id in counts, on: entry.id === cat, none: entry.id in counts && !counts[entry.id] && entry.id !== "all"
  });
  const all = ROW_CATS.flatMap(key => rows[key]);
  const picked = all.find(row => row.id === state.pick) ?? null;
  const sections = (cat === "all" ? ALL_ROWS : ROW_CATS.includes(cat) ? [cat] : []).filter(key => cat !== "all" || rows[key].length)
    .map(key => ({ key, label: L(C(`Cat.${key}`)), rows: rows[key].map(row => ({ ...row, on: row.id === picked?.id })), sub: cat === "all" }));
  const show = key => cat === key || cat === "all";
  const suggestion = picked ? null : suggestionOf(rows.strikes, hud.target ?? null, hud.rawEconomy);

  let go = null;
  if (picked) {
    const verb = picked.kind === "strike" ? L(D("AttackVerb")) : picked.kind === "passive" ? L(C("Post")) : picked.direct ? L(C("Use")) : L("ARCHUD.ActionHud.All.Open");
    const reason = picked.kind === "passive" ? "" : picked.direct && !picked.canUse ? picked.blocked : "";
    go = { verb, name: picked.name, id: picked.id, disabled: Boolean(reason), tip: reason || picked.partOf || picked.effect || picked.name,
      icon: picked.kind === "passive" ? "fa-solid fa-comment" : picked.kind === "strike" ? "fa-solid fa-dice-d20" : picked.direct ? "fa-solid fa-bolt" : "fa-solid fa-up-right-from-square" };
  }
  go = endTurnButton(hud, go) ?? go;
  const menu = [
    { id: "damage", label: L(C("Menu.damage")), icon: "fa-solid fa-burst", disabled: picked?.kind !== "strike" },
    { id: "critical", label: L(C("Menu.critical")), icon: "fa-solid fa-burst", disabled: picked?.kind !== "strike" },
    { id: "open", label: L("ARCHUD.ActionHud.All.Menu.open"), icon: "fa-solid fa-sliders", disabled: !picked?.actionId },
    { id: "endTurn", label: L(C("Menu.endTurn")), icon: "fa-solid fa-flag-checkered", disabled: !hud.turn?.canEnd }
  ];
  const footer = { ...footerBlocks(hud, conditions), go, suggestion, menu, menuOpen: Boolean(state.menuOpen), menuTip: menu.filter(entry => !entry.disabled).map(entry => entry.label).join(", ") || L(C("Menu.title")) };
  return {
    header: headerOf(actor), cat, index, sections, columns: sections.length > 0, query: state.query ?? "",
    conditions: show("conditions") ? conditions : null,
    intel: show("intel") ? intelView(actor) : null,
    notes: show("notes") ? notesView(actor) : null,
    stats: show("stats") ? statsView(actor) : null,
    defenses: show("defenses") ? defensesView(actor) : null,
    inventory: show("inventory") ? { rows: inventory, empty: !inventory.length } : null,
    isAll: cat === "all", footer, picked: picked?.id ?? "", rowsById: Object.fromEntries(all.map(row => [row.id, row]))
  };
}

export const creatureCount = actor => (isCreature(actor) ? list(actor.items).filter(item => ["weapon", "feat", "spell"].includes(item?.type)).length : 0);
