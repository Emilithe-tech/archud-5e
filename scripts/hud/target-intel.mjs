/**
 * What players learn about the creatures they target, under the GM's reveal mode:
 *
 *  - Always hidden:       name (if the token shows it), portrait, conditions and an optional health band.
 *  - Always shown:        every fact.
 *  - Study:               successful Study checks reveal facts in the GM's order.
 *  - GM toggle:           the GM reveals facts by hand from the HUD.
 *  - Mechanic auto reveal: facts the dice expose (AC after an attack, a save after the creature rolls it,
 *                          a vulnerability, resistance or immunity once damage meets it).
 *
 * The GM can also hand out facts by hand in the Study and mechanic modes, true or false. A false fact keeps
 * its made-up value in the entry's lies; players see it as they would the true one.
 * Knowledge is stored per party and per creature (all tokens of one world actor share it).
 */
import {
  DEFAULT_HEALTH_BANDS, DEFAULT_RECALL_ORDER, GRANTABLE_MODES, HP_DISPLAY, INTEL_FACTS, INTEL_FACT_IDS, IWR_KEYS, LIE_CONDITIONS, LIE_DAMAGE_TYPES, MODULE_ID,
  REVEAL_MODES, REVEAL_MODE_LABELS, SAVE_KEYS, clamp, number, setting
} from "./constants.mjs";
import { abilityLabel, activeConditions, actorLevel, armorClass, crText, defenses, hitPoints, partyFor, playersCanSeeName, saveModifier } from "./dnd5e.mjs";

const STORE = "intel";

export function revealMode() {
  const mode = setting("revealMode", REVEAL_MODES.RECALL);
  return Object.values(REVEAL_MODES).includes(mode) ? mode : REVEAL_MODES.RECALL;
}

/** Lowercase dashed key, without what it doesn't apply to ("Slashing (except Silvered)" → "slashing"). */
export function iwrSlug(value) {
  return String(value ?? "").replace(/\s*\(.*\)\s*$/, "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export function recallOrder(raw = setting("recallOrder", DEFAULT_RECALL_ORDER)) {
  const chosen = String(raw ?? "").split(/[\s,]+/).map(entry => entry.trim().toLowerCase()).filter(entry => INTEL_FACT_IDS.includes(entry));
  return [...new Set([...chosen, ...INTEL_FACT_IDS])];
}

export function healthBands() {
  const configured = setting("healthBands", null);
  const source = Array.isArray(configured) && configured.length ? configured : DEFAULT_HEALTH_BANDS;
  return source
    .map(entry => ({ id: String(entry.id ?? ""), label: String(entry.label ?? entry.id ?? ""), min: clamp(entry.min, 0, 100) }))
    .filter(entry => entry.id && entry.label)
    .sort((left, right) => right.min - left.min);
}

export function healthPercent(pool) {
  const max = Math.max(0, number(pool?.max));
  return max ? clamp(Math.round(number(pool?.value) / max * 100), 0, 100) : 0;
}

export function qualitativeHealth(pool, bands = healthBands()) {
  const percent = healthPercent(pool);
  const band = percent <= 0 ? bands.at(-1) : bands.find(entry => percent >= entry.min && entry.min > 0) ?? bands.at(-2) ?? bands.at(-1);
  // The bar split into one segment per band above Down, filled up to this band.
  const live = bands.filter(entry => entry.min > 0);
  const filled = percent <= 0 ? 0 : live.filter(entry => entry.min <= (band?.min ?? 0)).length;
  return { id: band?.id ?? "", label: band?.label ?? "", percent, bar: percent <= 0 ? 0 : Math.max(6, band?.min ?? 0), segments: { filled, total: live.length } };
}

/** Target HP estimates or the HP bar: Off, Contextual or On. */
export function hpDisplay(kind) {
  const value = String(setting(kind === "bar" ? "hpBar" : "hpEstimate", HP_DISPLAY.ON) || "");
  return Object.values(HP_DISPLAY).includes(value) ? value : HP_DISPLAY.ON;
}

/** A made-up maximum keeps the damage the creature has really taken: it shows as hurt as it is, out of the false total. */
export function falseHitPoints(pool, max) {
  const fake = Math.max(1, Math.round(number(max)));
  const lost = Math.max(0, number(pool?.max) - number(pool?.value));
  const value = number(pool?.value) <= 0 ? 0 : clamp(fake - lost, 1, fake);
  return { value, max: fake, temp: 0 };
}

export function creatureKey(actor) {
  return String(actor?.id ?? actor?.uuid ?? "unknown").replace(/[^A-Za-z0-9_-]/g, "_");
}

export function partyKey(viewerActor = null) {
  const party = (viewerActor ? partyFor(viewerActor) : null) ?? globalThis.game?.actors?.party ?? null;
  return String(party?.id ?? "party").replace(/[^A-Za-z0-9_-]/g, "_");
}

function readStore() {
  const store = setting(STORE, {});
  return store && typeof store === "object" ? store : {};
}

export function knownFacts(party, creature) {
  const facts = readStore()?.[party]?.[creature]?.facts;
  return Array.isArray(facts) ? facts.map(String) : [];
}

/** The made-up values the party holds for a creature, by fact. */
export function knownLies(party, creature) {
  const lies = readStore()?.[party]?.[creature]?.lies;
  return lies && typeof lies === "object" ? { ...lies } : {};
}

/** A fact's value as the HUD shows it: a number, or a list of damage types or conditions. */
export function factValue(actor, fact) {
  if (fact === "level") return actorLevel(actor);
  if (fact === "hp") return number(hitPoints(actor).max);
  if (fact === "ac") return armorClass(actor);
  if (SAVE_KEYS.includes(fact)) return saveModifier(actor, fact);
  if (IWR_KEYS.includes(fact)) return (defenses(actor)[fact] ?? []).map(entry => ({ type: entry.type || iwrSlug(entry.label), value: entry.value ?? null }));
  return null;
}

const signedText = value => (number(value) >= 0 ? `+${number(value)}` : String(number(value)));

/** How a vulnerability, resistance or immunity reads in a list: "cold", "poison". */
export const iwrText = entry => String(entry?.type ?? "").replace(/-/g, " ");

/** A fact's value as text: "23", "+13", "cold, fire", "None". */
export function factText(fact, value) {
  if (IWR_KEYS.includes(fact)) return Array.isArray(value) && value.length ? value.map(iwrText).join(", ") : "None";
  if (SAVE_KEYS.includes(fact)) return signedText(value);
  if (fact === "level") return crText(value);
  return String(number(value));
}

/** Whether a made-up value is the same as the truth (then it isn't a lie). */
export function sameFact(fact, left, right) {
  if (!IWR_KEYS.includes(fact)) return number(left) === number(right);
  const key = list => (Array.isArray(list) ? list : []).map(entry => `${iwrSlug(entry.type)}:${entry.value ?? ""}`).sort().join("|");
  return key(left) === key(right);
}

const spread = (rng, low, high) => (low + Math.floor(rng() * (high - low + 1))) * (rng() < 0.5 ? -1 : 1);

/** A believable wrong value for a fact: a number a few points off, a total some way off, a vulnerability the creature
 *  doesn't have, or the ones it has left out. */
export function inventLie(actor, fact, rng = Math.random) {
  if (fact === "level") return Math.max(0, Math.ceil(number(actorLevel(actor))) + spread(rng, 1, 2));
  if (fact === "ac" || SAVE_KEYS.includes(fact)) return number(factValue(actor, fact)) + spread(rng, 2, 4);
  if (fact === "hp") {
    const max = Math.max(1, number(hitPoints(actor).max));
    const lie = Math.max(1, Math.round(max * (rng() < 0.5 ? 0.55 + rng() * 0.3 : 1.2 + rng() * 0.5)));
    return lie === max ? max + 5 : lie;
  }
  if (IWR_KEYS.includes(fact)) {
    const all = defenses(actor);
    if ((all[fact] ?? []).length) return [];
    const taken = new Set(IWR_KEYS.flatMap(key => (all[key] ?? []).map(entry => iwrSlug(entry.type || entry.label))));
    const free = (fact === "conditions" ? LIE_CONDITIONS : LIE_DAMAGE_TYPES).filter(type => !taken.has(type));
    const type = free[Math.floor(rng() * free.length) % free.length] ?? (fact === "conditions" ? "charmed" : "cold");
    return [{ type, value: null }];
  }
  return null;
}

/** Allies, player-owned creatures and party members are never hidden from the party. */
export function isAlly(actor, viewer = globalThis.game?.user) {
  if (!actor) return false;
  if (actor.type === "character" || actor.hasPlayerOwner) return true;
  // GMs pass every permission test, so only a player's own observer access counts here.
  return Boolean(viewer && !viewer.isGM && actor.testUserPermission?.(viewer, "OBSERVER"));
}

/** The next facts a Study check reveals, in the GM's order. */
export function nextRecallFacts(known = [], count = 1, order = recallOrder()) {
  const have = new Set(known);
  return order.filter(fact => !have.has(fact)).slice(0, Math.max(0, count));
}

export function canWriteIntel(user = globalThis.game?.user) {
  return Boolean(user?.isGM);
}

function entryWith(entry, name, facts, lies) {
  const out = { name, facts, updated: Date.now() };
  if (Object.keys(lies).length) out.lies = lies;
  return out;
}

/** Add facts to what a party knows about a creature, with made-up values for the false ones (lies: fact → value).
 *  GM only (the store is a world setting). */
export async function revealFacts(targetActor, facts = [], { party = partyKey(null), lies = null } = {}) {
  if (!canWriteIntel() || !targetActor) return [];
  const store = globalThis.foundry?.utils?.deepClone?.(readStore()) ?? structuredClone(readStore());
  const creature = creatureKey(targetActor);
  const entry = store[party]?.[creature] ?? { name: targetActor.name, facts: [] };
  const before = new Set(entry.facts ?? []);
  const added = [...new Set(facts.map(String).filter(Boolean))].filter(fact => !before.has(fact));
  if (!added.length && !lies) return [];
  store[party] ??= {};
  store[party][creature] = entryWith(entry, targetActor.name, [...before, ...added], { ...(entry.lies ?? {}), ...(lies ?? {}) });
  await globalThis.game.settings.set(MODULE_ID, STORE, store);
  return added;
}

/** The GM's editor: the party knows a fact, with a made-up value (lie) or the truth (lie null). A value equal to the
 *  real one is the truth. */
export async function setFact(targetActor, fact, { party = partyKey(null), lie = null } = {}) {
  if (!canWriteIntel() || !targetActor || !INTEL_FACT_IDS.includes(fact)) return false;
  const store = globalThis.foundry?.utils?.deepClone?.(readStore()) ?? structuredClone(readStore());
  const creature = creatureKey(targetActor);
  const entry = store[party]?.[creature] ?? { name: targetActor.name, facts: [] };
  const facts = [...new Set([...(entry.facts ?? []), fact])];
  const lies = { ...(entry.lies ?? {}) };
  if (lie === null || lie === undefined || sameFact(fact, lie, factValue(targetActor, fact))) delete lies[fact];
  else lies[fact] = lie;
  store[party] ??= {};
  store[party][creature] = entryWith(entry, targetActor.name, facts, lies);
  await globalThis.game.settings.set(MODULE_ID, STORE, store);
  return true;
}

export async function concealFacts(targetActor, facts = [], { party = partyKey(null) } = {}) {
  if (!canWriteIntel() || !targetActor) return [];
  const store = globalThis.foundry?.utils?.deepClone?.(readStore()) ?? structuredClone(readStore());
  const creature = creatureKey(targetActor);
  const entry = store[party]?.[creature];
  if (!entry) return [];
  const drop = new Set(facts.map(String));
  // Hiding a whole category also hides the individual types learned from damage.
  const removed = (entry.facts ?? []).filter(fact => drop.has(fact) || drop.has(fact.split(":")[0]));
  entry.facts = (entry.facts ?? []).filter(fact => !removed.includes(fact));
  for (const fact of drop) delete entry.lies?.[fact];
  if (entry.lies && !Object.keys(entry.lies).length) delete entry.lies;
  await globalThis.game.settings.set(MODULE_ID, STORE, store);
  return removed;
}

export async function toggleFact(targetActor, fact, options = {}) {
  const known = knownFacts(options.party ?? partyKey(null), creatureKey(targetActor));
  return known.includes(fact) ? concealFacts(targetActor, [fact], options) : revealFacts(targetActor, [fact], options);
}

/**
 * Reveal or hide one vulnerability, resistance or immunity ("resistances:cold"). Hiding one of a list the party knows whole
 * keeps the others known, each on its own.
 */
export async function toggleIwrEntry(targetActor, fact, options = {}) {
  const [key] = String(fact).split(":");
  const party = options.party ?? partyKey(null);
  if (!IWR_KEYS.includes(key) || !knownFacts(party, creatureKey(targetActor)).includes(key)) return toggleFact(targetActor, fact, { ...options, party });
  const others = (defenses(targetActor)?.[key] ?? []).map(entry => `${key}:${iwrSlug(entry.label)}`).filter(id => id !== fact);
  await concealFacts(targetActor, [key], { ...options, party });
  return others.length ? revealFacts(targetActor, others, { ...options, party }) : null;
}

export async function resetIntel(targetActor = null, { party = null } = {}) {
  if (!canWriteIntel()) return false;
  const store = globalThis.foundry?.utils?.deepClone?.(readStore()) ?? structuredClone(readStore());
  if (!targetActor && !party) {
    await globalThis.game.settings.set(MODULE_ID, STORE, {});
    return true;
  }
  for (const [key, creatures] of Object.entries(store)) {
    if (party && key !== party) continue;
    if (targetActor) delete creatures[creatureKey(targetActor)];
    else delete store[key];
  }
  await globalThis.game.settings.set(MODULE_ID, STORE, store);
  return true;
}

/** Every vulnerability, resistance and immunity the viewer knows, with its damage type (for the defenses grid). */
function knownIwrEntries(iwr, facts, everything) {
  return IWR_KEYS.flatMap(key => (iwr[key] ?? []).filter(entry => everything || facts.has(key)
    || [entry.name, entry.label, entry.type].some(label => facts.has(`${key}:${iwrSlug(label)}`)))
    .map(entry => ({ category: key, type: entry.type, label: entry.label, value: entry.value })));
}

function iwrView(iwr, facts, everything) {
  return Object.fromEntries(IWR_KEYS.map(key => {
    const entries = iwr[key] ?? [];
    if (everything || facts.has(key)) return [key, { known: true, complete: true, entries: entries.map(entry => entry.label) }];
    const learned = entries.filter(entry => [entry.name, entry.label, entry.type].some(label => facts.has(`${key}:${iwrSlug(label)}`)));
    return [key, { known: learned.length > 0, complete: false, entries: learned.map(entry => entry.label) }];
  }));
}

const EMPTY_TARGET = Object.freeze({ selected: false, name: "No target", resources: {}, conditions: [], saves: [], iwr: {}, intel: { known: 0, total: INTEL_FACTS.length } });

export function getTargetIntelPresentation(token, { viewerActor = null, user = globalThis.game?.user } = {}) {
  const actor = token?.actor ?? null;
  if (!actor) return { ...EMPTY_TARGET, mode: revealMode() };
  const mode = revealMode();
  const gm = Boolean(user?.isGM);
  const ally = isAlly(actor, user);
  const everything = gm || ally || mode === REVEAL_MODES.SHOWN;
  const party = gm ? partyKey(null) : partyKey(viewerActor);
  const stored = mode === REVEAL_MODES.HIDDEN && !gm ? [] : knownFacts(party, creatureKey(actor));
  const facts = new Set(everything ? INTEL_FACT_IDS : stored);
  const has = fact => everything || facts.has(fact);
  // Players see a false fact's made-up value as they would the truth.
  const lies = everything ? {} : Object.fromEntries(Object.entries(knownLies(party, creatureKey(actor))).filter(([fact]) => facts.has(fact)));
  const told = (fact, real) => fact in lies ? lies[fact] : real;

  // Health: exact once the party knows the Hit Points (a false total keeps the damage really taken). Until then the
  // band's name and a bar split into the bands, each by its setting: Off, Contextual (once the party has learned
  // something, true or false), On. The GM, allies and Always shown see it exact.
  const real = hitPoints(actor);
  const hp = "hp" in lies ? falseHitPoints(real, lies.hp) : real;
  const band = qualitativeHealth(hp);
  const studied = facts.size > 0;
  const shows = kind => { const value = hpDisplay(kind); return value === HP_DISPLAY.ON || (value === HP_DISPLAY.CONTEXTUAL && studied); };
  const exact = everything || facts.has("hp");
  const bar = everything || shows("bar");
  const word = !exact && shows("estimate");
  const health = exact
    ? { visible: true, exact: true, bar, value: hp.value, max: hp.max, temp: hp.temp, percent: healthPercent(hp), state: band.label, stateId: band.id }
    : { visible: bar || word, exact: false, bar, word, segments: band.segments, state: word ? band.label : "", stateId: band.id, percent: bar ? band.bar : 0 };
  const allIwr = defenses(actor);
  const iwr = iwrView(allIwr, new Set(stored), everything);
  const iwrEntries = knownIwrEntries(allIwr, new Set(stored), everything).filter(entry => !(entry.category in lies));
  for (const key of IWR_KEYS.filter(key => key in lies)) {
    const made = Array.isArray(lies[key]) ? lies[key] : [];
    iwr[key] = { known: true, complete: true, entries: made.map(iwrText) };
    iwrEntries.push(...made.map(entry => ({ category: key, type: entry.type, label: iwrText(entry), value: entry.value ?? null })));
  }
  const iwrComplete = Object.fromEntries(IWR_KEYS.map(key => [key, everything || new Set(stored).has(key)]));
  // For the GM, count what the party has learned rather than what the GM can see.
  const partyView = gm && !ally ? (mode === REVEAL_MODES.SHOWN ? new Set(INTEL_FACT_IDS) : mode === REVEAL_MODES.HIDDEN ? new Set() : new Set(stored)) : null;
  const partyIwr = partyView ? iwrView(defenses(actor), partyView, mode === REVEAL_MODES.SHOWN) : iwr;
  const counted = fact => partyView ? partyView.has(fact) || (IWR_KEYS.includes(fact) && partyIwr[fact]?.known) : has(fact) || (IWR_KEYS.includes(fact) && iwr[fact]?.known);
  const knownCount = INTEL_FACT_IDS.filter(counted).length;
  const grantable = gm && !ally && GRANTABLE_MODES.includes(mode);
  const canSeeName = gm || ally || playersCanSeeName(token);

  return {
    selected: true,
    actor,
    token,
    mode,
    modeLabel: REVEAL_MODE_LABELS[mode],
    ally,
    name: canSeeName ? token?.document?.name ?? token?.name ?? actor.name : globalThis.game?.i18n?.localize?.("ARCHUD.ActionHud.TargetPanel.UnknownName") ?? "Unknown Creature",
    img: actor.img,
    level: has("level") ? told("level", actorLevel(actor)) : null,
    health,
    ac: has("ac") ? told("ac", armorClass(actor)) : null,
    saves: SAVE_KEYS.map(key => ({ key, label: abilityLabel(key), value: has(key) ? told(key, saveModifier(actor, key)) : null, known: has(key) })),
    iwr,
    iwrEntries,
    iwrComplete,
    iwrRows: IWR_KEYS.map(key => ({ key, label: key[0].toUpperCase() + key.slice(1), ...iwr[key], text: iwr[key].known ? (iwr[key].entries.length ? iwr[key].entries.join(", ") : "None") : "?" })),
    conditions: activeConditions(actor),
    intel: { known: knownCount, total: INTEL_FACTS.length, everything, label: gm && !ally ? "Party knows" : "Intel" },
    grantable,
    facts: grantable ? INTEL_FACTS.map(fact => ({ ...fact, known: partyView.has(fact.id) || (IWR_KEYS.includes(fact.id) && partyIwr[fact.id]?.known ? "partial" : false) })) : [],
    canRecall: !gm && !ally && mode === REVEAL_MODES.RECALL && actor.type === "npc"
  };
}
