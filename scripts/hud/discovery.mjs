/**
 * Everything an actor can do from the HUD, in one shape: attacks, features, standard actions, spells, items and hotbar
 * macros. Read from dnd5e's activities, so whatever a book, another module or the table itself puts on the sheet is here
 * the same way: what it costs is the activity's own activation, not a list of known names.
 */
import { HUD_DOMAINS, number, setting } from "./constants.mjs";
import { activitiesOf, concentrates, configLabel, kindOf, list, rulesVersion } from "./dnd5e.mjs";
import { KNOWN_COSTS, effectsOfUse, identifierOf } from "./features.mjs";
import { changeCost, changeFor, changedEffects, slugOfItem } from "./custom-actions.mjs";
import { castOptions, isPrepared, isRitual, needsConcentration, spellActivities, spellSource, usesSlot } from "./spells.mjs";
import { amountsOf, rechargeText, stockOf } from "./stock.mjs";
import { standardActions } from "./standard.mjs";

const providers = new Map();
const L = (key, fallback = key) => { const text = globalThis.game?.i18n?.localize?.(key); return text && text !== key ? text : fallback; };

/** Other modules can add HUD actions: registerHudActionProvider("my-module", actor => [...]). */
export function registerHudActionProvider(id, provider) {
  if (!id || typeof provider !== "function") throw new TypeError("HUD action providers need an id and a function.");
  providers.set(String(id), provider);
  return () => providers.delete(String(id));
}

const TIMED = new Set(["action", "bonus", "reaction"]);
const LONG = new Set(["minute", "hour", "day", "longRest", "shortRest"]);

/** An activity's activation as the HUD's cost: an action, a bonus action, a reaction, legendary actions, nothing, or time. */
export function costOfActivation(activation = {}) {
  const type = String(activation?.type ?? "");
  const value = Math.max(1, number(activation?.value, 1));
  if (TIMED.has(type)) return { type, actions: 1 };
  if (type === "legendary" || type === "mythic") return { type: "legendary", actions: value };
  if (type === "lair") return { type: "lair", actions: 0 };
  if (type === "crew") return { type: "action", actions: 1 };
  if (LONG.has(type)) return { type: "long", actions: 0, label: timeLabel(type, activation) };
  // special, the start or end of a turn, the start of combat, a module's own, or nothing named: it costs none of the turn
  return { type: "free", actions: 0, when: type && type !== "special" ? configLabel("activityActivationTypes", type) : "" };
}

function timeLabel(type, activation) {
  const value = number(activation?.value, 1);
  const label = configLabel("activityActivationTypes", type);
  return ["minute", "hour", "day"].includes(type) ? `${value} ${label.toLowerCase()}${value === 1 ? "" : "s"}` : label;
}

function baseAction(fields) {
  const cost = fields.cost ?? { type: "action", actions: 1 };
  return {
    id: "", kind: "action", domain: "actions", name: "", img: "", summary: "", configurable: false, disabled: false, disabledReason: "",
    attack: false, actorUuid: "", traits: [], effects: {}, ...fields, cost,
    tags: [...new Set([...(fields.traits ?? []), ...(fields.tags ?? [])].filter(Boolean).map(String))]
  };
}

/** Names dnd5e gives an activity nobody named ("Attack", "Save"…): the item's own name says more. */
const PLAIN_NAMES = new Set(["attack", "cast", "check", "damage", "enchant", "forward", "heal", "order", "save", "summon", "teleport", "transform", "utility", "use", "activate"]);
export function activityName(item, activity, { alone = true } = {}) {
  const own = String(activity?.name ?? "").trim();
  if (alone || !own) return String(item?.name ?? own);
  const plain = PLAIN_NAMES.has(own.toLowerCase()) || own === L(activity?.metadata?.title ?? "", "");
  // a weapon keeps its name: "Quarterstaff", and "Quarterstaff: Shillelagh" for its other attack
  if (item?.type === "weapon") return plain && kindOf(activity) === "attack" ? String(item.name) : `${item.name}: ${own}`;
  return plain ? `${item.name}: ${own}` : own;
}

const typeOf = item => String(item?.system?.type?.value ?? "");
const attunementMissing = item => {
  const needs = item?.system?.attunement === "required" || item?.system?.attunement === 1;
  return needs && !item.system.attuned;
};
/** Why something carried can't be used as it is: not in hand, not worn, not attuned. */
function notReady(item) {
  if (!["weapon", "equipment"].includes(item?.type)) return "";
  if (typeOf(item) === "natural" || item.system?.equipped === undefined) return attunementMissing(item) ? L("ARCHUD.ActionHud.DnD.NotAttuned", "Not attuned") : "";
  if (!item.system.equipped) return L("ARCHUD.ActionHud.DnD.NotEquipped", "Not equipped");
  return attunementMissing(item) ? L("ARCHUD.ActionHud.DnD.NotAttuned", "Not attuned") : "";
}

/** The common fields of anything run by one of dnd5e's activities. */
function activityFields(actor, item, activity, { alone = true } = {}) {
  const change = changeFor(actor, slugOfItem(item, activity)) ?? null;
  const read = KNOWN_COSTS[identifierOf(item)] ? { type: KNOWN_COSTS[identifierOf(item)], actions: 1 } : costOfActivation(activity.activation);
  const effects = changedEffects(change, effectsOfUse(item, activity, { rules: rulesVersion() }));
  const stock = stockOf(actor, activity);
  let short = stock.find(entry => !entry.enough);
  // no level 1 slot left for it, but a higher one would do
  if (short?.kind === "slots" && amountsOf(actor, activity)?.options?.some(option => option.usable)) short = null;
  const shown = [short, ...stock].find(entry => entry?.max > 0 && entry.kind !== "slots") ?? null;
  const recharge = rechargeText(shown?.item === item ? item : activity) || rechargeText(item);
  return {
    name: activityName(item, activity, { alone }), img: item.img || activity.img, itemId: item.id, itemUuid: item.uuid, activityId: activity.id, activityType: kindOf(activity),
    identifier: identifierOf(item), source: alone ? "" : String(item.name ?? ""), changeSlug: slugOfItem(item, activity),
    // the GM's change to its cost (custom-actions.mjs), else its activation
    cost: changeCost(change) ?? read, baseCost: read, effects, baseEffects: effectsOfUse(item, activity, { rules: rulesVersion() }),
    frequency: shown ? { value: shown.value, max: shown.max, name: shown.item && shown.item !== item ? shown.name : "", recharge } : null,
    disabled: Boolean(short), disabledReason: short ? (recharge ? L("ARCHUD.ActionHud.DnD.NotRecharged", "Not recharged yet") : short.kind === "slots" ? L("ARCHUD.ActionHud.DnD.NoSlots", "No spell slots left") : L("ARCHUD.ActionHud.DnD.NoUses", "No uses left")) : "",
    concentration: concentrates(activity),
    condition: String(activity.activation?.condition ?? "")
  };
}

/* ---------- attacks ---------- */

/** A weapon that is thrown or shoots, for the card's picture of how it reaches. */
export const isRangedWeapon = item => ["simpleR", "martialR", "siege"].includes(typeOf(item)) || list(item?.system?.properties).includes("amm");
export const isUnarmedStrike = (item, activity = null) => identifierOf(item) === "unarmed-strike" || /^unarmed strike$/i.test(String(item?.name ?? "")) || (activity?.attack?.type?.classification || item?.system?.attackClassification) === "unarmed";

/** Read a creature's items one by one: one that can't be read is left out and named, and the rest stay. */
function eachItem(actor, read) {
  return list(actor?.items).flatMap(item => {
    try { return read(item); } catch (error) { console.warn(`archud-5e | Couldn't read ${item?.name} (${actor?.name})`, error); return []; }
  });
}

function strikeActions(actor) {
  return eachItem(actor, item => {
    if (item.type === "spell") return [];
    const activities = activitiesOf(item).filter(activity => kindOf(activity) === "attack" && !activity.isHidden && !activity.isRider);
    return activities.map(activity => {
      const alone = activities.length === 1;
      const weapon = item.type === "weapon";
      const reason = weapon ? notReady(item) : activity.canUse === false ? L("ARCHUD.ActionHud.DnD.CantUse", "Can't be used now") : "";
      const fields = activityFields(actor, item, activity, { alone });
      return baseAction({
        ...fields, id: `strike:${item.id}:${activity.id}`, kind: "strike", domain: "strikes",
        melee: String(activity.actionType ?? "").startsWith("r") ? false : true,
        // an attack made with a weapon is one of the Attack action's; a feature's own attack is what its activation says
        attack: weapon && ["action", "bonus", "reaction"].includes(fields.cost.type), weapon, unarmed: isUnarmedStrike(item, activity),
        configurable: true, ready: !reason, canAttack: !reason, disabled: Boolean(reason) || fields.disabled, disabledReason: reason || fields.disabledReason,
        category: typeOf(item), tags: [...list(item.system?.properties).map(key => configLabel("itemProperties", key)), item.system?.type?.baseItem ?? "", fields.source]
      });
    });
  });
}

/** A character can always strike unarmed; without the item on the sheet, using this puts dnd5e's own there first. */
function unarmedStrike(actor, strikes) {
  if (actor?.type !== "character" || strikes.some(action => action.unarmed)) return [];
  return [baseAction({
    id: "strike:unarmed", kind: "strike", domain: "strikes", name: L("ARCHUD.ActionHud.DnD.UnarmedStrike", "Unarmed Strike"), img: "icons/skills/melee/unarmed-punch-fist.webp",
    attack: true, weapon: true, unarmed: true, melee: true, addsItem: "unarmed-strike", cost: { type: "action", actions: 1 }, configurable: true, ready: true, canAttack: true, category: "simpleM"
  })];
}

/* ---------- features, gear, consumables ---------- */

/** Activities with nothing named to spend, roll or apply say how a passive feature works; they aren't something to use. */
function isPassive(activity) {
  if (activity.activation?.type || list(activity.consumption?.targets).length) return false;
  if (kindOf(activity) === "utility" && list(activity.effects).length) return false;
  if (["damage", "heal", "save", "attack", "check", "summon", "teleport", "transform"].includes(kindOf(activity))) return false;
  return !(kindOf(activity) === "utility" && activity.roll?.formula);
}

/** Things that aren't used in play from the HUD: crafting orders, and an attack listed with the weapons. */
const skipped = activity => ["order"].includes(kindOf(activity)) || activity.isHidden || activity.isRider;

function itemActions(actor) {
  return eachItem(actor, item => {
    if (["spell", "consumable", "class", "subclass", "background", "race", "loot", "facility"].includes(item.type) && item.type !== "race") return [];
    const all = activitiesOf(item).filter(activity => !skipped(activity));
    const usable = all.filter(activity => kindOf(activity) !== "attack" && !isPassive(activity) && !(kindOf(activity) === "cast" && activity.cachedSpell));
    // Cunning Action (2014) is one activity that is any of three actions
    return usable.map(activity => {
      const alone = all.length === 1;
      const fields = activityFields(actor, item, activity, { alone });
      const reason = notReady(item);
      return baseAction({
        ...fields, id: alone ? `item:${item.id}` : `item:${item.id}:${activity.id}`, kind: "item-action", domain: item.type === "feat" || item.type === "race" ? "actions" : "items",
        multiattack: identifierOf(item) === "multiattack" || /^multiattack\b/i.test(item.name ?? ""),
        gear: !["feat", "race"].includes(item.type), category: item.type === "feat" ? typeOf(item) : item.type,
        disabled: Boolean(reason) || fields.disabled, disabledReason: reason || fields.disabledReason,
        configurable: true, tags: [fields.source, configLabel("featureTypes", typeOf(item)), item.type]
      });
    });
  });
}

function standardList(actor) {
  return standardActions().filter(entry => !entry.when || entry.when(actor)).map(entry => {
    const change = changeFor(actor, `std.${entry.slug}`);
    return baseAction({
      id: `std:${entry.slug}`, kind: "system-action", domain: "actions", actionSlug: entry.slug, changeSlug: `std.${entry.slug}`, name: L(`ARCHUD.ActionHud.Standard.${entry.slug}`, entry.slug.replace(/^./, char => char.toUpperCase())),
      img: entry.img, icon: entry.icon, cost: changeCost(change) ?? entry.cost, baseCost: entry.cost, effects: changedEffects(change, entry.effects ?? {}), baseEffects: entry.effects ?? {},
      attack: Boolean(entry.attack), stands: Boolean(entry.stands), statistics: entry.skills, checkDC: entry.dc ?? null, save: entry.save, contest: entry.contest, choices: entry.choices ?? [], applies: entry.applies ?? "",
      ruleKey: entry.ruleKey, configurable: entry.skills.length > 1 || Boolean(entry.save || entry.contest || entry.choices?.length), section: "basic"
    });
  });
}

/* ---------- spells ---------- */

/** What one version of a spell uses up itself (once a day for free), and whether there is enough of it. */
function choiceStock(actor, activity) {
  const stock = stockOf(actor, activity);
  const shown = stock.find(entry => !entry.enough) ?? stock.find(entry => entry.max > 0) ?? null;
  return { uses: shown?.max > 0 ? { value: shown.value, max: shown.max } : null, enough: stock.every(entry => entry.enough) };
}

function spellActions(actor) {
  return eachItem(actor, spell => {
    if (spell.type !== "spell" || !isPrepared(spell)) return [];
    const activities = spellActivities(spell);
    if (!activities.length) return [];
    const source = spellSource(actor, spell);
    if (spell.flags?.dnd5e?.cachedFor && (!source?.activity || source.activity.canUse === false)) return [];
    const options = castOptions(actor, spell, activities[0]);
    // a version that takes no slot (once a day for free) can be cast with none left
    const free = activities.find(entry => entry.activation?.type && !usesSlot(spell, entry) && stockOf(actor, entry).every(stock => stock.enough));
    const activity = free && !options.some(option => option.usable) ? free : activities[0];
    const change = changeFor(actor, slugOfItem(spell));
    const cost = changeCost(change) ?? costOfActivation(activity.activation?.type ? activity.activation : spell.system?.activation);
    const usable = options.filter(option => option.usable);
    const level = number(spell.system?.level);
    const school = configLabel("spellSchools", spell.system?.school);
    // a creature's Frightful Presence that casts Fear goes by its own name
    const titled = actor.type === "npc" && source?.item?.type === "feat" && activitiesOf(source.item).length === 1;
    const from = source?.item ? titled ? spell.name : source.item.name : "";
    const reason = source?.item && source.item.type !== "consumable" ? notReady(source.item) : "";
    return [baseAction({
      id: `spell:${spell.id}`, kind: "spell", domain: "spells", name: titled ? source.item.name : spell.name, img: spell.img, itemId: spell.id, spellId: spell.id, activityId: activity.id, activityType: kindOf(activity), identifier: identifierOf(spell), changeSlug: slugOfItem(spell),
      cost, baseCost: cost, castTime: cost.label ?? "", rank: level, isCantrip: level === 0, ritual: isRitual(spell), concentration: needsConcentration(spell, activity),
      source: from, effects: changedEffects(change, {}), rollsAttack: activities.some(entry => kindOf(entry) === "attack"),
      castOptions: options, configurable: options.length > 1 || activities.length > 1,
      choices: activities.length > 1 ? activities.map(entry => ({ id: entry.id, name: activityName(spell, entry, { alone: false }).replace(`${spell.name}: `, ""), type: kindOf(entry), cost: costOfActivation(entry.activation), slot: Boolean(entry.activation?.type) && usesSlot(spell, entry), ...choiceStock(actor, entry) })) : [],
      disabled: Boolean(reason) || (!free && usable.length === 0), disabledReason: reason ? reason : free || usable.length ? "" : options.some(option => option.slot) || !options.length ? L("ARCHUD.ActionHud.DnD.NoSlots", "No spell slots left") : L("ARCHUD.ActionHud.DnD.NoUses", "No uses left"),
      condition: String(activity.activation?.condition ?? ""), category: school, tags: [school, from, level === 0 ? "cantrip" : `level ${level}`, spell.system?.method ?? ""]
    })];
  });
}

/* ---------- consumables and macros ---------- */

function consumableActions(actor) {
  return eachItem(actor, item => {
    if (item.type !== "consumable") return [];
    // ammunition is spent by the attack; what it does to a creature it hits (an Arrow of Slaying's save) follows for nothing
    const ammo = typeOf(item) === "ammo";
    const all = activitiesOf(item).filter(activity => !skipped(activity) && !(kindOf(activity) === "cast" && activity.cachedSpell) && !(ammo && kindOf(activity) === "enchant"));
    const quantity = number(item.system?.quantity, 1);
    return all.filter(activity => kindOf(activity) !== "attack").map(activity => {
      const fields = activityFields(actor, item, activity, { alone: all.length === 1 });
      if (ammo) fields.cost = { type: "free", actions: 0 };
      const empty = quantity <= 0 && !ammo;
      return baseAction({
        ...fields, id: all.length === 1 ? `consumable:${item.id}` : `consumable:${item.id}:${activity.id}`, kind: "consumable", domain: "items", category: typeOf(item) || "consumable", quantity, configurable: true,
        disabled: empty || fields.disabled, disabledReason: empty ? L("ARCHUD.ActionHud.DnD.NoneLeft", "None left") : fields.disabledReason, tags: [configLabel("consumableTypes", typeOf(item)), fields.source]
      });
    });
  });
}

export function macroActions(user = globalThis.game?.user) {
  const hotbar = user?.hotbar ?? {};
  return Object.entries(hotbar).sort(([left], [right]) => Number(left) - Number(right)).flatMap(([slot, macroId]) => {
    const macro = globalThis.game?.macros?.get?.(macroId);
    return macro ? [baseAction({ id: `macro:${macro.id}`, kind: "macro", domain: "macros", name: macro.name, img: macro.img, macroId: macro.id, slot: Number(slot) || 0, cost: { type: "free", actions: 0 } })] : [];
  });
}

const safely = (what, read) => {
  try { return read(); } catch (error) { console.warn(`archud-5e | Couldn't read the actor's ${what}`, error); return []; }
};

export function discoverHudActions(actor, { user = globalThis.game?.user, includeMacros = true, context = {} } = {}) {
  if (!actor) return [];
  const supplied = [...providers].flatMap(([id, provider]) => {
    try {
      return list(provider(actor, context)).map(action => baseAction({ ...action, provider: id }));
    } catch (error) {
      console.error(`archud-5e | Action provider ${id} failed`, error);
      return [];
    }
  });
  const strikes = safely("attacks", () => strikeActions(actor));
  const all = [
    ...strikes, ...unarmedStrike(actor, strikes),
    ...safely("features", () => itemActions(actor)),
    ...(setting("standardActions", true) !== false ? safely("standard actions", () => standardList(actor)) : []),
    ...safely("spells", () => spellActions(actor)),
    ...safely("items", () => consumableActions(actor)),
    ...supplied,
    ...(includeMacros ? macroActions(user) : [])
  ];
  return [...new Map(all.filter(action => action.id).map(action => [action.id, action])).values()];
}

export function availableDomains(actions, companions = []) {
  return HUD_DOMAINS.filter(domain => domain === "companions" ? companions.length > 0 : actions.some(action => action.domain === domain));
}
