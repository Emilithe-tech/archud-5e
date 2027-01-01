/**
 * Thin read-only adapters over dnd5e's actor data. Every other HUD module reads the system through these, so a change in
 * dnd5e's data only needs fixing in one place.
 */
import { INCAPACITATING, number } from "./constants.mjs";

export const list = value => Array.isArray(value) ? value : value && typeof value[Symbol.iterator] === "function" ? [...value] : value?.contents ?? [];
const L = key => { const text = globalThis.game?.i18n?.localize?.(key); return text && text !== key ? text : ""; };
export const config = () => globalThis.CONFIG?.DND5E ?? {};
/** "modern" (the 2024 rules) or "legacy" (2014): the world's own Rules Version setting. */
export function rulesVersion() {
  const value = globalThis.dnd5e?.settings?.rulesVersion ?? (() => { try { return globalThis.game?.settings?.get?.("dnd5e", "rulesVersion"); } catch { return null; } })();
  return value === "legacy" ? "legacy" : "modern";
}

/** A label from one of dnd5e's config tables: an entry can be a string or an object with a label, localized or not yet. */
export function configLabel(table, key, field = "label") {
  const entry = config()[table]?.[key];
  const raw = typeof entry === "string" ? entry : entry?.[field] ?? entry?.label ?? entry?.name ?? "";
  return L(raw) || String(raw || "");
}

export function attributesOf(actor) {
  return actor?.system?.attributes ?? {};
}

export function hitPoints(actor) {
  const hp = attributesOf(actor).hp ?? {};
  const max = number(hp.effectiveMax, number(hp.max) + number(hp.tempmax));
  return { value: Math.max(0, number(hp.value)), max: Math.max(0, max), temp: Math.max(0, number(hp.temp)) };
}

export function armorClass(actor) {
  const ac = attributesOf(actor).ac?.value;
  return ac !== null && ac !== undefined && Number.isFinite(Number(ac)) ? Number(ac) : null;
}

/** Heroic Inspiration (Inspiration in the 2014 rules): a character has it or doesn't. */
export function inspiration(actor) {
  if (actor?.type !== "character") return null;
  return { value: attributesOf(actor).inspiration ? 1 : 0, max: 1 };
}

/** What the creature is concentrating on: the effect, and the spell it belongs to. */
export function concentration(actor) {
  const effects = list(actor?.concentration?.effects);
  return effects.map(effect => {
    const data = effect?.flags?.dnd5e?.item ?? {};
    const item = actor?.items?.get?.(data.id) ?? effectItem(effect) ?? data.data ?? null;
    const label = String(effect?.name ?? "").replace(/^[^:]*:\s*/, "");
    return { id: String(effect?.id ?? ""), name: String(item?.name ?? label), img: String(item?.img ?? effect?.img ?? ""), item };
  });
}

/** The spell or item an effect comes from: the item it's on, or the one whose use put it there. */
export function effectItem(effect) {
  if (effect?.parent?.documentName === "Item") return effect.parent;
  const from = effect?.system?.origin ?? {};
  for (const uuid of [from.activity, from.item, effect?.origin, effect?.flags?.dnd5e?.item?.uuid, from.effect]) {
    let source = null;
    try { source = uuid ? globalThis.fromUuidSync?.(uuid, { strict: false }) ?? null : null; } catch { source = null; }
    const item = source?.documentName === "Item" ? source : source?.item ?? (source?.parent?.documentName === "Item" ? source.parent : null);
    if (item) return item;
  }
  return null;
}

export function initiativeModifier(actor) {
  const total = attributesOf(actor).init?.total ?? attributesOf(actor).init?.mod;
  return Number.isFinite(Number(total)) ? Number(total) : null;
}

export function passivePerception(actor) {
  const passive = actor?.system?.skills?.prc?.passive;
  return Number.isFinite(Number(passive)) ? Number(passive) : null;
}

/** Every Speed the creature has, in the scene's own units (feet unless the world uses meters). */
export function speeds(actor) {
  const movement = attributesOf(actor).movement ?? {};
  const table = movement.speeds ?? movement;
  const known = Object.keys(config().movementTypes ?? { walk: 1, burrow: 1, climb: 1, fly: 1, swim: 1 });
  const out = {};
  for (const type of known) {
    const value = Number(table?.[type]);
    if (type !== "jump" && Number.isFinite(value) && value > 0) out[type] = value;
  }
  return out;
}

/** The Speed a creature moves at now: the kind its token is set to (Fly, Swim…) when it has it, else its walking Speed. */
export function moveSpeed(actor, token = null) {
  const all = speeds(actor);
  const kind = String(token?.movementAction ?? "");
  if (kind !== "walk" && all[kind]) return all[kind];
  return all.walk ?? Math.max(0, ...Object.values(all));
}

export function actorLevel(actor) {
  if (actor?.type === "character") return number(actor.system?.details?.level);
  const cr = actor?.system?.details?.cr;
  return cr === null || cr === undefined ? null : number(cr);
}

/** "1/4", "5": a Challenge Rating as the books print it. */
export function crText(cr) {
  if (cr === null || cr === undefined || cr === "") return "";
  const value = Number(cr);
  return { 0.125: "1/8", 0.25: "1/4", 0.5: "1/2" }[value] ?? String(value);
}

export function saveModifier(actor, key) {
  const value = actor?.system?.abilities?.[key]?.save;
  const mod = typeof value === "object" && value !== null ? value.value : value;
  return mod !== null && mod !== undefined && Number.isFinite(Number(mod)) ? Number(mod) : null;
}

export function abilityModifier(actor, key) {
  const mod = actor?.system?.abilities?.[key]?.mod;
  return Number.isFinite(Number(mod)) ? Number(mod) : null;
}

export const abilityLabel = key => configLabel("abilities", key) || String(key ?? "").toUpperCase();
/** The abilities a creature has, in dnd5e's order: the six, and Honor, Sanity or a module's own when the world uses them. */
export function abilityKeys(actor) {
  const own = actor?.system?.abilities ?? {};
  return Object.keys(config().abilities ?? own).filter(key => own[key]);
}
export const abilityShort = key => (configLabel("abilities", key, "abbreviation") || String(key ?? "")).toUpperCase();
export const damageLabel = type => configLabel("damageTypes", type) || configLabel("healingTypes", type) || String(type ?? "").replace(/^./, char => char.toUpperCase());
/** dnd5e's own picture for a damage type or for healing. */
export const damageIcon = type => String(config().damageTypes?.[type]?.icon ?? config().healingTypes?.[type]?.icon ?? "");

/* ---------- conditions ---------- */

export function hasCondition(actor, ...slugs) {
  const statuses = actor?.statuses;
  if (!statuses?.has) return false;
  return slugs.some(slug => statuses.has(slug));
}

/** A condition's level (Exhaustion 1–6); 1 for one that is simply there. */
export function conditionValue(actor, slug) {
  if (!hasCondition(actor, slug)) return 0;
  const levels = number(actor?.system?.conditions?.[slug]) || (slug === "exhaustion" ? number(attributesOf(actor).exhaustion) : 0);
  return Math.max(1, levels);
}

/** The first condition that stops the creature taking actions, bonus actions and reactions; null when it can act. */
export function isIncapacitated(actor) {
  if (!actor) return null;
  const found = INCAPACITATING.find(slug => hasCondition(actor, slug));
  if (found && list(actor.system?.traits?.ci?.value).includes(found)) return null;
  return found ?? null;
}

const statusData = id => {
  const effects = globalThis.CONFIG?.statusEffects;
  return (Array.isArray(effects) ? effects.find(effect => effect?.id === id) : effects?.[id]) ?? config().conditionTypes?.[id] ?? config().statusEffects?.[id] ?? null;
};
/** A status's name. dnd5e's conditions have theirs localized already, its other statuses give a key. */
function statusName(slug) {
  const data = statusData(slug);
  const name = data?.name ?? data?.label ?? "";
  return L(name) || String(name) || String(slug);
}
/** Every condition and status a creature can be given: dnd5e's conditions, then its other statuses (dodging, hidden, cover…). */
export function allConditions() {
  const table = globalThis.CONFIG?.statusEffects;
  const entries = Array.isArray(table) ? table : Object.values(table ?? {});
  const conditions = config().conditionTypes ?? {};
  return entries.filter(entry => entry?.id && entry.hud !== false).map(entry => ({
    slug: String(entry.id), name: statusName(entry.id), img: String(entry.img ?? ""),
    condition: Object.hasOwn(conditions, entry.id) && !conditions[entry.id]?.pseudo
  }));
}

/** Statuses dnd5e has a rules page for under another name. */
const STATUS_RULES = {
  dodging: "dodge", coverHalf: "halfcover", coverThreeQuarters: "threequarterscover", coverTotal: "totalcover", surprised: "surprise",
  encumbered: "encumbrance", heavilyEncumbered: "encumbrance", exceedingCarryingCapacity: "carryingcapacity"
};
/** The rules page dnd5e links a condition to (a compendium journal page's uuid). */
export function conditionReference(slug) {
  const rule = config().rules?.[STATUS_RULES[slug] ?? slug];
  return String(config().conditionTypes?.[slug]?.reference ?? config().statusEffects?.[slug]?.reference ?? rule?.reference ?? (typeof rule === "string" ? rule : ""));
}

/** Statuses the HUD shows elsewhere or that say nothing by themselves. */
const QUIET = new Set(["bloodied", "concentrating"]);

/**
 * What is on the creature now: conditions and statuses (each with its level when it has one), then temporary effects such
 * as Bless or Haste. Concentration has its own place, so it isn't repeated here.
 */
export function activeConditions(actor) {
  const out = new Map();
  const idle = new Set(), live = new Set();
  for (const effect of list(actor?.allApplicableEffects?.() ?? actor?.effects)) {
    if (!effect) continue;
    const statuses = list(effect.statuses);
    const off = effect.disabled || effect.active === false;
    for (const id of statuses) (off ? idle : live).add(id);
    if (off || statuses.includes("concentrating")) continue;
    const slug = statuses.find(id => !QUIET.has(id)) ?? "";
    if (statuses.length && !slug) continue;
    if (!statuses.length && !(effect.isTemporary ?? number(effect.duration?.remaining) > 0)) continue;
    const own = statuses.length === 1 || effect.type === "condition";
    const value = slug === "exhaustion" ? conditionValue(actor, slug) : null;
    // dnd5e names Exhaustion with its level, which is shown beside it
    const name = slug === "exhaustion" && own ? statusName(slug) : String(effect.name || statusName(slug));
    const key = own && slug ? slug : String(effect.id ?? name);
    if (!out.has(key)) out.set(key, { id: String(effect.id ?? slug), slug, name, img: String(effect.img ?? effect.icon ?? statusData(slug)?.img ?? ""), value, own: Boolean(own && slug) });
  }
  // A status another effect brings (Paralyzed is also Incapacitated): shown, not edited on its own. One whose effect is
  // switched off (Poisoned on a Petrified creature) isn't on it.
  for (const slug of list(actor?.statuses)) {
    if (idle.has(slug) && !live.has(slug)) continue;
    if (QUIET.has(slug) || out.has(slug) || [...out.values()].some(entry => entry.slug === slug)) continue;
    const data = statusData(slug);
    if (data) out.set(slug, { id: slug, slug, name: statusName(slug), img: String(data.img ?? ""), value: slug === "exhaustion" ? conditionValue(actor, slug) : null, own: false });
  }
  return [...out.values()];
}

/* ---------- damage traits ---------- */

const damageTraits = trait => {
  const bypass = list(trait?.bypasses).map(key => configLabel("itemProperties", key)).filter(Boolean);
  const physical = new Set(["bludgeoning", "piercing", "slashing"]);
  const entries = list(trait?.value).map(type => {
    const label = damageLabel(type);
    const note = bypass.length && physical.has(type) ? ` (${globalThis.game?.i18n?.format?.("ARCHUD.ActionHud.DnD.Except", { list: bypass.join(", ") }) ?? `except ${bypass.join(", ")}`})` : "";
    return { type: String(type), label: `${label}${note}`, name: label, value: null };
  });
  for (const custom of String(trait?.custom ?? "").split(";").map(text => text.trim()).filter(Boolean)) entries.push({ type: custom.toLowerCase().replace(/[^a-z0-9]+/g, "-"), label: custom, name: custom, value: null });
  return entries;
};

/** Vulnerabilities, resistances, immunities and the conditions it can't have. */
export function defenses(actor) {
  const traits = actor?.system?.traits ?? {};
  const conditions = list(traits.ci?.value).map(slug => { const name = statusName(slug); return { type: String(slug), label: name, name, value: null }; });
  for (const custom of String(traits.ci?.custom ?? "").split(";").map(text => text.trim()).filter(Boolean)) conditions.push({ type: custom.toLowerCase(), label: custom, name: custom, value: null });
  return { vulnerabilities: damageTraits(traits.dv), resistances: damageTraits(traits.dr), immunities: damageTraits(traits.di), conditions };
}

/** What one creature takes of a damage type before anything is rolled: 0 immune, 0.5 resistant, 2 vulnerable, 1 otherwise. */
export function damageFactor(actor, type, properties = []) {
  const traits = actor?.system?.traits ?? {};
  const props = new Set(list(properties));
  const physical = config().damageTypes?.[type]?.isPhysical;
  const applies = trait => list(trait?.value).includes(type) && !(physical && list(trait?.bypasses).some(key => props.has(key)));
  if (applies(traits.di)) return 0;
  return (applies(traits.dr) ? 0.5 : 1) * (applies(traits.dv) ? 2 : 1);
}

/* ---------- who's who ---------- */

export const isCharacter = actor => actor?.type === "character";

/** "fiend", "undead"…: what a creature is. A character has its species' type. */
export function creatureType(actor) {
  const type = actor?.system?.details?.type;
  return String((typeof type === "string" ? type : type?.value) || (actor?.type === "character" ? actor?.system?.details?.race?.system?.type?.value ?? "humanoid" : "")).toLowerCase();
}
export const creatureTypeLabel = actor => configLabel("creatureTypes", creatureType(actor)) || String(actor?.system?.details?.type?.custom ?? "");

/** The party this actor belongs to: a group it is a member of, the world's primary party first. */
export function partyFor(actor) {
  const primary = globalThis.game?.actors?.party ?? null;
  const has = group => partyMembers(group).some(member => member?.id === actor?.id);
  if (primary && has(primary)) return primary;
  return list(globalThis.game?.actors).find(group => group?.type === "group" && has(group)) ?? null;
}

/** The party the players are in: the world's primary party, or without one the first group a player's character is in. */
export function playersParty() {
  return globalThis.game?.actors?.party ?? list(globalThis.game?.actors).find(group => group?.type === "group" && partyMembers(group).some(member => member?.hasPlayerOwner)) ?? null;
}

export function partyMembers(party) {
  const members = party?.system?.members;
  return list(members).map(member => member?.actor ?? member).filter(member => member?.id);
}

export function isPartyMember(actor) {
  return Boolean(partyFor(actor)) || Boolean(actor?.hasPlayerOwner && actor?.type === "character");
}

/** Which side a creature is on, by its token's disposition: 1 friendly, 0 neutral, -1 hostile, -2 secret. */
export function sideOf(actor, token = null) {
  const document = token?.document ?? token ?? actor?.token ?? actor?.getActiveTokens?.(false, true)?.[0] ?? null;
  const disposition = document?.disposition ?? actor?.prototypeToken?.disposition;
  return Number.isFinite(Number(disposition)) ? Number(disposition) : null;
}
export function sameSide(one, two, tokenOne = null, tokenTwo = null) {
  if (one && two && one === two) return true;
  if (one?.hasPlayerOwner && two?.hasPlayerOwner) return true;
  const a = sideOf(one, tokenOne), b = sideOf(two, tokenTwo);
  return a !== null && a === b;
}

/** Respect Foundry's token name visibility, so the HUD never leaks a hidden NPC's name. */
export function playersCanSeeName(token) {
  const document = token?.document ?? token;
  const modes = globalThis.CONST?.TOKEN_DISPLAY_MODES;
  if (!document || !modes || document.displayName === undefined) return true;
  if (document.actor?.hasPlayerOwner) return true;
  return [modes.HOVER, modes.ALWAYS].includes(document.displayName);
}

/** A token's name as this user may see it: a hidden NPC name reads "Unknown Creature" for players. */
export function visibleName(token, name = null) {
  const document = token?.document ?? token;
  const shown = name ?? document?.name ?? document?.actor?.name ?? "";
  if (!document || globalThis.game?.user?.isGM || playersCanSeeName(document)) return shown;
  return globalThis.game?.i18n?.localize?.("ARCHUD.ActionHud.TargetPanel.UnknownName") ?? "Unknown Creature";
}

/* ---------- items and activities ---------- */

export const activitiesOf = item => {
  const activities = item?.system?.activities;
  if (!activities) return [];
  return typeof activities.values === "function" ? [...activities.values()] : list(activities.contents ?? Object.values(activities));
};

const KINDS = ["attack", "cast", "check", "damage", "enchant", "forward", "heal", "order", "save", "summon", "teleport", "transform", "utility"];
/**
 * What kind of activity it is, as dnd5e names them. A module can add its own type, made from one of dnd5e's: it counts as
 * the type it says it is like, else as the one it is built on.
 */
export function kindOf(activity) {
  const type = String(activity?.type ?? "");
  if (!activity || KINDS.includes(type)) return type;
  if (activity.metadata?.like) return String(activity.metadata.like);
  const types = config().activityTypes ?? {};
  return KINDS.find(key => typeof types[key]?.documentClass === "function" && activity instanceof types[key].documentClass) ?? type;
}

export const activityOfItem = (item, id) => item?.system?.activities?.get?.(id) ?? activitiesOf(item).find(activity => (activity.id ?? activity._id) === id) ?? null;

/**
 * What an activity does: a Forward runs another of the item's activities (a spell's free casting), so its area, save and
 * damage are that one's. What it costs and uses up stays its own.
 */
export function resolved(activity) {
  let found = activity;
  for (let step = 0; step < 4 && kindOf(found) === "forward"; step += 1) {
    const next = activityOfItem(found.item, found.activity?.id);
    if (!next || next === found) break;
    found = next;
  }
  return found;
}
/** Whether using an activity takes concentration. A Forward has no duration of its own. */
export function concentrates(activity) {
  const does = resolved(activity);
  return Boolean(does?.duration?.concentration);
}

/** A caster's spell save DC and attack bonus. Null for a creature without a spellcasting ability. */
export function spellcasting(actor) {
  const spell = attributesOf(actor).spell ?? {};
  const own = attributesOf(actor).spellcasting ?? "";
  const classes = Object.values(actor?.spellcastingClasses ?? {})
    .map(entry => ({ levels: number(entry?.system?.levels), casting: entry?.spellcasting ?? entry?.system?.spellcasting ?? {} }))
    .sort((a, b) => b.levels - a.levels);
  if (!own && !classes.length) return null;
  // A class carries its own save DC and attack bonus; the actor's chosen ability says which class leads.
  const lead = (classes.find(entry => entry.casting.ability === own) ?? (own ? null : classes[0]))?.casting ?? null;
  const dc = number(lead?.save, number(spell.dc));
  const attack = number(lead?.attack, number(spell.attack, number(spell.mod) + number(attributesOf(actor).prof)));
  const casts = classes.length > 0 || list(actor?.itemTypes?.spell).length > 0;
  return dc && casts ? { dc, attack, ability: own || lead?.ability || "" } : null;
}

/** Spell slots, lowest first: Pact Magic's, or another casting method's a module adds, beside the slot level they cast at. */
export function spellSlots(actor) {
  return Object.entries(actor?.system?.spells ?? {})
    .map(([key, slot]) => {
      const type = String(slot?.type || (key === "pact" ? "pact" : "spell"));
      const apart = type !== "spell";
      return { key, level: number(slot?.level), value: Math.max(0, number(slot?.value)), max: Math.max(0, number(slot?.max)), type, pact: apart, name: apart ? configLabel("spellcasting", type) || type : "" };
    })
    .filter(slot => slot.level > 0 && (slot.max > 0 || slot.value > 0))
    .sort((a, b) => a.level - b.level || Number(a.pact) - Number(b.pact));
}

export const legendary = actor => {
  const actions = actor?.system?.resources?.legact ?? {};
  const resist = actor?.system?.resources?.legres ?? {};
  return {
    actions: number(actions.max) > 0 ? { value: Math.max(0, number(actions.value, number(actions.max) - number(actions.spent))), max: number(actions.max) } : null,
    resistances: number(resist.max) > 0 ? { value: Math.max(0, number(resist.value, number(resist.max) - number(resist.spent))), max: number(resist.max) } : null
  };
};

/** The scene's grid distance and unit ("5 ft", "1.5 m"). */
export function gridUnits() {
  const grid = globalThis.canvas?.scene?.grid ?? globalThis.canvas?.grid ?? {};
  return { step: number(grid.distance, 5) || 5, unit: String(grid.units || "ft") };
}
