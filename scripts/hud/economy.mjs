/**
 * A D&D turn: an action, a bonus action, a reaction and movement in feet.
 *
 * The Attack action is one action that holds several attacks (Extra Attack), so the first attack spends the action and
 * the rest are already paid for. What is paid for is kept as credits: the Attack action's attacks, a creature's
 * Multiattack with what it is made of, Flurry of Blows' two strikes, Haste's extra action. An attack or an action a
 * credit holds costs nothing and uses that credit up.
 *
 * Everything is stored on the combatant, so every window shows the same turn and it can be undone.
 */
import { MODULE_ID, MOVEMENT_OVER, number, setting } from "./constants.mjs";
import { abilityModifier, activitiesOf, conditionValue, hasCondition, isIncapacitated, list, moveSpeed, rulesVersion, spellSlots } from "./dnd5e.mjs";
import { attackAction, attackSwaps, bonusAttackSources, effectsOfUse, extraAttackSources, identifierOf, ignoresLoading, multiattackOf, reactionsFrom } from "./features.mjs";
import { changeFor, slugOfItem } from "./custom-actions.mjs";
import { commandNeeded, companionMaster, companionSeat, realCombatant } from "./companions.mjs";

const whole = value => Math.max(0, Math.floor(number(value)));
const feet = value => Math.max(0, Math.round(number(value) * 10) / 10);
const FLAG = "economy";
const T = (key, data, fallback) => {
  const id = `ARCHUD.ActionHud.DnD.${key}`;
  const text = data ? globalThis.game?.i18n?.format?.(id, data) : globalThis.game?.i18n?.localize?.(id);
  return text && text !== id ? text : fallback;
};

/** The creature's combatant, or for a companion without one its seat on its master's combatant (companions.mjs). */
export function combatantForActor(actor, combat = globalThis.game?.combat) {
  if (!actor || !combat) return null;
  return realCombatant(actor, combat) ?? companionSeat(actor, combat);
}

export function isActiveCombatant(combatant, combat = combatant?.combat ?? globalThis.game?.combat) {
  return Boolean(combatant && combat?.combatant?.id === combatant.id);
}

/* ---------- what the creature's features say about its turn ---------- */

let profiles = new WeakMap();
/** Forget what was read: an item was added, changed or taken away. */
export const clearProfiles = () => { profiles = new WeakMap(); };

/**
 * What the creature's own items say about attacking: how many attacks the Attack action holds, its Multiattack, what can
 * stand in for an attack, and what lets it attack as a bonus action.
 */
export function turnProfile(actor) {
  if (!actor) return { attacks: { count: 1, name: "", id: "" }, multi: null, swaps: [], bonus: [], extra: [], reactions: { extra: 0, everyTurn: false, names: [] } };
  const known = profiles.get(actor);
  if (known) return known;
  const items = [...list(actor.items), ...effectSpells(actor)];
  const classLevel = item => {
    // the class a feature came with: dnd5e keeps where an advancement put it
    const root = String(item?.flags?.dnd5e?.advancementRoot ?? item?.flags?.dnd5e?.advancementOrigin ?? "").split(".")[0];
    const from = actor.items?.get?.(root);
    // Extra Attack from a class of its own name ("Multiattack" is every Black Flag class's)
    const own = from?.type === "class" ? from : from?.type === "subclass" ? items.find(entry => entry.type === "class" && entry.identifier === from.system?.classIdentifier) : null;
    if (own) return number(own.system?.levels);
    // no record of it (a hand-made sheet): SRD 5.1's growing Extra Attack is the fighter's
    return number(items.find(entry => entry.type === "class" && identifierOf(entry) === "fighter")?.system?.levels);
  };
  const override = item => {
    const change = changeFor(actor, slugOfItem(item));
    // on a feature with nothing to use (Extra Attack itself), its attacks are the Attack action's
    return change && Number(change.attacks) > 0 ? { attacks: Number(change.attacks), attackAction: activitiesOf(item).length ? 0 : Number(change.attacks) } : null;
  };
  // Bestial Fury is the ranger's feature, but the second attack is the beast's
  const fury = actor.type === "npc" ? list(companionMaster(actor)?.items).find(item => item.type === "feat" && identifierOf(item) === "bestial-fury") : null;
  const profile = {
    attacks: actor.type === "npc" ? { count: fury ? 2 : 1, name: String(fury?.name ?? ""), id: "" } : attackAction(items, { classLevel, override }),
    multi: actor.type === "character" ? null : multiattackOf(items, { override, summonLevel: number(actor.flags?.dnd5e?.summon?.level) }),
    swaps: attackSwaps(items),
    bonus: bonusAttackSources(items),
    extra: extraAttackSources(items, { rules: rulesVersion() }),
    reactions: reactionsFrom(items, { prof: number(actor.system?.attributes?.prof), modifier: name => abilityModifier(actor, name.slice(0, 3)) })
  };
  profiles.set(actor, profile);
  return profile;
}

/** Spells the creature is under that say how it attacks (Tenser's Transformation), read like a feature of its own. */
function effectSpells(actor) {
  return list(actor?.effects).flatMap(effect => {
    if (!effect?.origin || effect.disabled || effect.active === false) return [];
    let source = null;
    try { source = globalThis.fromUuidSync?.(effect.origin, { strict: false }) ?? null; } catch { source = null; }
    const spell = source?.documentName === "Item" ? source : source?.item ?? source?.parent ?? null;
    if (spell?.type !== "spell") return [];
    return [{ type: "feat", id: String(spell.id ?? ""), name: String(spell.name ?? ""), system: { identifier: spell.system?.identifier, description: spell.system?.description, activities: {} } }];
  });
}

/** Whether an effect of that name comes from a spell (Haste, Slow): a weapon's Slow mastery only takes Speed. */
function spellEffect(actor, pattern) {
  return list(actor?.allApplicableEffects?.() ?? actor?.effects).find(effect => {
    if (!effect || effect.disabled || effect.active === false || !pattern.test(String(effect.name ?? ""))) return false;
    const changes = list(effect.changes ?? effect.system?.changes);
    return changes.some(change => /attributes\.ac|abilities\.dex/.test(String(change?.key ?? ""))) || !changes.some(change => /movement/.test(String(change?.key ?? "")));
  }) ?? null;
}

/* ---------- the start of a turn ---------- */

/** What a creature gets at the start of its turn: one of each, less what its conditions and effects take. */
export function turnLimits(actor) {
  const notes = [];
  const stopped = isIncapacitated(actor);
  if (stopped) {
    const name = globalThis.game?.i18n?.localize?.(globalThis.CONFIG?.DND5E?.conditionTypes?.[stopped]?.name ?? "") || stopped.replace(/^./, char => char.toUpperCase());
    notes.push(T("CantAct", { condition: name }, `${name}: no actions`));
    return { actions: 0, bonus: 0, reactions: 0, notes, credits: [], either: false };
  }
  const credits = [];
  const hasted = spellEffect(actor, /^\s*hasted?\b/i);
  if (hasted) {
    const name = String(hasted.name);
    notes.push(T("Hasted", { name }, `${name}: one more action`));
    credits.push({ id: "haste", name, cost: "action", left: 1, max: 1, last: true, kinds: ["attack", "dash", "disengage", "hide", "utilize"], parts: [{ count: 1, left: 1, refs: [] }] });
  }
  const slowed = spellEffect(actor, /^\s*slow(ed)?\s*$/i);
  if (slowed) notes.push(T("Slowed", { name: slowed.name }, `${slowed.name}: an action or a bonus action, no reaction`));
  const more = turnProfile(actor).reactions;
  const extraReactions = whole(actor?.getFlag?.(MODULE_ID, "extraReactions")) + whole(more.extra);
  if (more.names.length) notes.push(`${more.names.join(", ")}: ${more.everyTurn ? T("ReactionEveryTurn", null, "a reaction on every turn") : T("Reactions", { count: 1 + extraReactions }, `${1 + extraReactions} reactions`)}`);
  return { actions: 1, bonus: 1, reactions: slowed ? 0 : 1 + extraReactions, notes, credits, either: Boolean(slowed) };
}

/** A companion's turn, in its master's: it waits for a command when its rules say so (the Dodge action until then). */
export function companionLimits(actor, { commanded = false } = {}) {
  const base = turnLimits(actor);
  const needs = commandNeeded(actor);
  if (!needs || commanded) return base;
  return { ...base, actions: 0, bonus: 0, credits: [], notes: [...base.notes, T("NotCommanded", null, "Not commanded")] };
}

const limitsFor = (combatant, actor, stored = {}) => (combatant?.isSeat ? companionLimits(actor, { commanded: Boolean(stored.commanded) }) : turnLimits(actor));

/* ---------- movement ---------- */

export function movementDistanceForHistory(token, history = []) {
  const waypoints = Array.from(history ?? []);
  if (waypoints.length < 2 || typeof token?.measureMovementPath !== "function") return 0;
  const measurement = token.measureMovementPath(waypoints) ?? {};
  const cost = Number(measurement.cost);
  if (Number.isFinite(cost) && cost > 0) return cost;
  return Math.max(0, number(measurement.distance));
}

/**
 * The token's recorded path for this turn. The economy remembers the last movement recorded when the turn began (`from`):
 * the path starts where that movement ended. Foundry 14 clears every token's history at the start of each turn, before
 * or after the economy is set up; with that movement gone, the whole history is this turn's.
 */
export function turnMovementHistory(token, start = 0, from = undefined) {
  const history = Array.from(token?.movementHistory ?? token?._source?._movementHistory ?? []);
  if (typeof from === "string") {
    const at = from ? history.findLastIndex(waypoint => waypoint?.movementId === from) : -1;
    return at >= 0 ? history.slice(at) : history;
  }
  const offset = whole(start);
  return history.length >= offset ? history.slice(offset) : history;
}

/** The movement the token's history ends with: where the next turn's path starts. */
export const lastMovementId = token => String(Array.from(token?.movementHistory ?? []).at(-1)?.movementId ?? "");
const movementFromOf = stored => (typeof stored?.movementFrom === "string" ? stored.movementFrom : undefined);

/** Moving further than the Speed on your own turn takes the Dash action for it, or only shows. */
export const movementOver = () => (setting("movementOver", MOVEMENT_OVER.DASH) === MOVEMENT_OVER.SHOW ? MOVEMENT_OVER.SHOW : MOVEMENT_OVER.DASH);

export function movementSpent(actor, combat = globalThis.game?.combat, stored = storedEconomy(combatantForActor(actor, combat))) {
  const token = combatantForActor(actor, combat)?.token;
  const history = turnMovementHistory(token, stored?.movementStart, movementFromOf(stored));
  try {
    return movementDistanceForHistory(token, history);
  } catch (error) {
    console.warn(`${MODULE_ID} | Could not measure recorded token movement`, error);
    return 0;
  }
}

/** Dashes it takes to have moved this far. */
export function dashesFor(used, speed) {
  return speed > 0 && used > speed ? Math.ceil(Math.round((used / speed) * 1000) / 1000) - 1 : 0;
}

/** A feature that takes the Dash as a bonus action and costs nothing else (Cunning Action). */
export function freeBonusDash(actor) {
  for (const item of list(actor?.items)) {
    if (item?.type !== "feat") continue;
    const id = identifierOf(item);
    if (id === "cunning-action") return { itemId: item.id, activityId: "", name: item.name };
    for (const activity of activitiesOf(item)) {
      if (activity.activation?.type !== "bonus" || list(activity.consumption?.targets).length) continue;
      if (effectsOfUse(item, activity, { rules: rulesVersion() }).dash) return { itemId: item.id, activityId: activity.id, name: activity.name || item.name };
    }
  }
  return null;
}

/* ---------- reading the turn ---------- */

export function economyCycleKey(combat = globalThis.game?.combat) {
  if (!combat) return "outside-combat";
  return `${combat.id}:${whole(combat.round)}:${combat.combatant?.id ?? "none"}`;
}

/** Whose turn it is in which round: a creature that gets a reaction on every turn has it back once this changes. */
const turnKey = (combat = globalThis.game?.combat) => (combat ? `${combat.id}:${whole(combat.round)}:${whole(combat.turn)}` : "");

export function storedEconomy(combatant) {
  return combatant?.flags?.[MODULE_ID]?.[FLAG] ?? {};
}

export function getCombatEconomy(actor, combat = globalThis.game?.combat) {
  const combatant = combatantForActor(actor, combat);
  if (!combatant) return null;
  const stored = storedEconomy(combatant);
  const live = limitsFor(combatant, actor, stored);
  const limits = { actions: whole(stored.maxActions ?? live.actions), bonus: whole(stored.maxBonus ?? live.bonus), reactions: whole(stored.maxReactions ?? live.reactions) };
  const speed = feet(moveSpeed(actor, combatant.token));
  const active = isActiveCombatant(combatant, combat);
  const dash = whole(stored.dash);
  const stood = feet(stored.stood);
  const movementUsed = setting("trackMovement", true) ? feet(movementSpent(actor, combat, stored) + stood) : 0;
  const movementMax = feet(speed * (1 + dash));
  return {
    combatant,
    key: String(stored.key ?? ""),
    actions: whole(stored.actions ?? limits.actions),
    bonus: whole(stored.bonus ?? limits.bonus),
    reactions: turnProfile(actor).reactions.everyTurn && stored.reactedAt && stored.reactedAt !== turnKey(combat) ? Math.max(1, whole(stored.reactions)) : whole(stored.reactions ?? limits.reactions),
    reactedAt: String(stored.reactedAt ?? ""),
    // how many attacks this turn, for "Attack 2 of 3" and the history
    attacks: active ? whole(stored.attacks) : 0,
    // off its turn only what a reaction opened is left (Retaliation's attack)
    credits: list(stored.credits ?? live.credits).filter(credit => credit && (active || credit.cost === "reaction")),
    movement: Math.max(0, feet(movementMax - movementUsed)), movementMax, movementUsed, speed, dash, stood,
    over: Math.max(0, feet(movementUsed - movementMax)),
    limits, either: Boolean(stored.either ?? live.either),
    movementStart: whole(stored.movementStart), movementFrom: movementFromOf(stored),
    notes: stored.notes ?? live.notes,
    // the Light weapon attacked with in the Attack action, and the extra attack it allows
    light: active ? String(stored.light ?? "") : "", offhand: Boolean(stored.offhand),
    // the weapon last attacked with, and the once-a-turn extra attacks already made (Horde Breaker, Cleave)
    struck: active ? String(stored.struck ?? "") : "", extras: active ? list(stored.extras).map(String) : [],
    // Loading weapons already shot with the action being spent
    shot: active ? list(stored.shot).map(String) : [],
    // a spell slot used this turn, and what the spell was cast with
    slot: active ? stored.slot ?? null : null,
    disengage: active && Boolean(stored.disengage), dodge: Boolean(stored.dodge),
    commanded: Boolean(stored.commanded),
    active
  };
}

export function canUpdateCombatant(combatant) {
  const user = globalThis.game?.user;
  return Boolean(user?.isGM || combatant?.isOwner || combatant?.testUserPermission?.(user, "OWNER"));
}

const copyCredits = credits => list(credits).map(credit => ({
  ...credit,
  parts: list(credit.parts).map(part => ({ ...part, refs: list(part.refs).map(ref => ({ ...ref })) })),
  uses: list(credit.uses).map(use => ({ ...use, refs: list(use.refs).map(ref => ({ ...ref })) })),
  ...(credit.swaps ? { swaps: { ...credit.swaps, refs: list(credit.swaps.refs).map(ref => ({ ...ref })) } } : {})
}));

/** The plain stored fields of an economy, used for writes and undo snapshots. */
export function economySnapshot(economy, combat = globalThis.game?.combat) {
  if (!economy) return null;
  return {
    key: economy.key || economyCycleKey(combat),
    actions: whole(economy.actions), bonus: whole(economy.bonus), reactions: whole(economy.reactions),
    maxActions: whole(economy.limits?.actions ?? economy.maxActions), maxBonus: whole(economy.limits?.bonus ?? economy.maxBonus), maxReactions: whole(economy.limits?.reactions ?? economy.maxReactions),
    attacks: whole(economy.attacks), credits: copyCredits(economy.credits),
    dash: whole(economy.dash), stood: feet(economy.stood), either: Boolean(economy.either),
    movementStart: whole(economy.movementStart),
    ...(typeof economy.movementFrom === "string" ? { movementFrom: economy.movementFrom } : {}),
    light: String(economy.light ?? ""), offhand: Boolean(economy.offhand), slot: economy.slot ?? null,
    struck: String(economy.struck ?? ""), extras: list(economy.extras).map(String), shot: list(economy.shot).map(String), reactedAt: String(economy.reactedAt ?? ""),
    disengage: Boolean(economy.disengage), dodge: Boolean(economy.dodge),
    notes: Array.isArray(economy.notes) ? [...economy.notes] : [],
    commanded: Boolean(economy.commanded)
  };
}

function freshEconomy(limits) {
  return {
    actions: limits.actions, bonus: limits.bonus, reactions: limits.reactions, maxActions: limits.actions, maxBonus: limits.bonus, maxReactions: limits.reactions,
    attacks: 0, credits: limits.credits ?? [], dash: 0, stood: 0, either: Boolean(limits.either), light: "", offhand: false, slot: null, struck: "", extras: [], shot: [], reactedAt: "", disengage: false, dodge: false,
    notes: limits.notes ?? [], commanded: false
  };
}

export async function resetCombatEconomy(combatant, combat = combatant?.combat ?? globalThis.game?.combat) {
  if (!combatant?.actor || !canUpdateCombatant(combatant)) return null;
  // the Dodge action lasts until the start of your next turn
  if (storedEconomy(combatant).dodge && hasCondition(combatant.actor, "dodging")) {
    try { await combatant.actor.toggleStatusEffect?.("dodging", { active: false }); } catch (error) { console.warn(`${MODULE_ID} | Couldn't end the Dodge`, error); }
  }
  if (combatant.isSeat) {
    const limits = companionLimits(combatant.actor);
    const economy = freshEconomy(limits);
    await combatant.reset(economyCycleKey(combat), economy);
    return { ...economy, key: economyCycleKey(combat) };
  }
  const limits = turnLimits(combatant.actor);
  const movementStart = Array.from(combatant.token?.movementHistory ?? []).length;
  const movementFrom = lastMovementId(combatant.token);
  const economy = { key: economyCycleKey(combat), ...freshEconomy(limits), movementStart, movementFrom };
  // A new turn: the old turn's history goes, and anything still readied is lost.
  await combatant.update({ [`flags.${MODULE_ID}.${FLAG}`]: economy, [`flags.${MODULE_ID}.undoHistory`]: [], [`flags.${MODULE_ID}.held`]: [] });
  return economy;
}

/** Reset the economy once per turn, at the start of the creature's own turn. */
export async function ensureCombatEconomy(actor, combat = globalThis.game?.combat) {
  const economy = getCombatEconomy(actor, combat);
  if (!economy) return null;
  if (economy.key === economyCycleKey(combat) || !economy.active) return economy;
  if (!canUpdateCombatant(economy.combatant)) return economy;
  await resetCombatEconomy(economy.combatant, combat);
  return getCombatEconomy(actor, combat);
}

/** Work out the economy after paying a cost. Returns null when the creature can't afford it. */
export function economyAfter(economy, cost = {}, { enforce = setting("enforceEconomy", true) } = {}) {
  if (!economy) return null;
  const next = economySnapshot(economy);
  const type = cost.type ?? "action";
  const pool = { action: "actions", bonus: "bonus", reaction: "reactions" }[type];
  if (!pool) return next;
  const count = Math.max(1, whole(cost.actions ?? 1));
  if (enforce && count > next[pool]) return null;
  next[pool] = Math.max(0, next[pool] - count);
  if (type === "reaction") next.reactedAt = turnKey();
  // Slow: one or the other on its turn
  if (next.either && type === "action") next.bonus = 0;
  if (next.either && type === "bonus") next.actions = 0;
  return next;
}

/* ---------- attacks ---------- */

const weaponProps = item => new Set(list(item?.system?.properties));
/** The weapon's mastery property, when this creature has learned that weapon's mastery. */
export function masteryOf(actor, item) {
  const mastery = String(item?.system?.mastery ?? "");
  if (!mastery || rulesVersion() !== "modern") return "";
  const known = new Set(list(actor?.system?.traits?.weaponProf?.mastery?.value));
  const options = list(item.system?.masteryOptions);
  return known.has(item.system?.type?.baseItem) || options.length ? mastery : "";
}

/** Whether a Multiattack's "uses X" is this action: Frightful Presence by name, or any cantrip or spell it casts. */
const usedBy = (use, action) => named(use.refs, action) || Boolean(use.spell && action?.kind === "spell" && action.cost?.type === "action" && (use.spell !== "cantrip" || action.isCantrip));
const named = (refs, action) => list(refs).some(ref => (ref.id && ref.id === action?.itemId) || (!ref.id && ref.name && String(ref.name).toLowerCase() === String(action?.name ?? "").toLowerCase()));

/** Whether an action is one a credit pays for: "attack", "use" (Frightful Presence in a Multiattack), "swap" (a breath for a bite) or "". */
export function creditHolds(credit, action, selections = {}) {
  if (!credit || !action) return "";
  const kinds = credit.kinds ?? ["attack"];
  if (action.kind === "system-action" && !action.attack) return credit.left > 0 && kinds.includes(action.actionSlug) ? "attack" : "";
  if (action.kind !== "strike" && list(credit.uses).some(use => use.left > 0 && usedBy(use, action))) return "use";
  if (!(credit.left > 0) || !kinds.includes("attack")) return "";
  const swaps = credit.swaps;
  if (swaps && whole(swaps.left) > 0) {
    if (action.kind === "spell") {
      const level = number(selections.level, action.isCantrip ? 0 : action.rank);
      if (action.cost?.type === "action" && ((swaps.cantrip && action.isCantrip) || (swaps.levels ?? []).includes(level) || (swaps.spells && named(swaps.refs, action)) || swaps.spells === true)) return "swap";
    } else if (action.kind !== "strike" && (named(swaps.refs, action) || (swaps.spells && /spellcasting/i.test(action.source ?? action.name ?? "")))) return "swap";
    if (action.kind === "strike" && named(swaps.refs, action) && !list(credit.parts).some(part => named(part.refs, action))) return "swap";
  }
  if (!action.attack && action.kind !== "strike") return "";
  if (action.kind === "spell") return "";
  if (credit.only === "unarmed") return action.unarmed || action.actionSlug === "grapple" || action.actionSlug === "shove" ? "attack" : "";
  const refs = list(credit.parts).flatMap(part => list(part.refs));
  if (!refs.length || action.kind === "system-action") return "attack";
  return named(refs, action) ? "attack" : "";
}

/** The credit that pays for an action now: what the turn already holds first, Haste's own action only once the action is spent. */
export function creditFor(economy, action, selections = {}) {
  if (!economy) return null;
  const credits = list(economy.credits).filter(credit => economy.active || credit.cost === "reaction");
  for (const credit of [...credits.filter(entry => !entry.last), ...(economy.actions > 0 ? [] : credits.filter(entry => entry.last))]) {
    const as = creditHolds(credit, action, selections);
    if (as) return { credit, as };
  }
  return null;
}

/** Use up what an action takes from a credit. */
function useCredit(credits, id, as, action) {
  return copyCredits(credits).map(credit => {
    if (credit.id !== id) return credit;
    if (as === "use") {
      const use = credit.uses.find(entry => entry.left > 0 && usedBy(entry, action));
      if (use) use.left -= 1;
      return credit;
    }
    credit.left = Math.max(0, credit.left - 1);
    if (as === "swap" && credit.swaps) credit.swaps.left = Math.max(0, whole(credit.swaps.left) - 1);
    // which of its attacks it was: the part that names it, else the biggest one left
    const open = credit.parts.filter(part => part.left > 0);
    const part = open.find(entry => named(entry.refs, action)) ?? open.sort((a, b) => b.left - a.left)[0];
    if (part) part.left -= 1;
    return credit;
  });
}

/** What the Attack action (or a creature's Multiattack) holds, before anything is used. */
export function openAttacks(profile, { action = null, multi = false, rules = rulesVersion() } = {}) {
  const read = profile?.multi?.read ?? null;
  const covers = read && (multi || !action || creditHolds({ left: 1, parts: read.parts, uses: read.uses.map(use => ({ left: use.count, refs: use.refs, spell: use.spell ?? "" })), swaps: read.swaps ? { ...read.swaps, left: 1 } : null }, action));
  if (read && covers && (read.count > 0 || read.uses.length)) {
    return {
      id: "multiattack", name: String(profile.multi.item?.name ?? "Multiattack"), itemId: String(profile.multi.item?.id ?? ""), cost: "action",
      left: read.count, max: read.count,
      parts: read.parts.map(part => ({ count: part.count, left: part.count, refs: part.refs })),
      uses: read.uses.map(use => ({ left: use.count, refs: use.refs, spell: use.spell ?? "" })),
      swaps: read.swaps ? { left: read.swaps.count, refs: read.swaps.refs, spells: Boolean(read.swaps.spells) } : null
    };
  }
  const count = Math.max(1, whole(profile?.attacks?.count) || 1);
  const swaps = list(profile?.swaps);
  return {
    id: "attack", name: T("AttackAction", null, "Attack"), itemId: String(profile?.attacks?.id ?? ""), cost: "action", left: count, max: count,
    parts: [{ count, left: count, refs: [] }], uses: [],
    swaps: swaps.length ? {
      left: Math.max(...swaps.map(swap => swap.count)), refs: swaps.filter(swap => swap.self).map(swap => ({ id: swap.itemId, name: swap.name })),
      cantrip: swaps.some(swap => swap.cantrip), levels: [...new Set(swaps.flatMap(swap => swap.levels ?? []))]
    } : null,
    rules
  };
}

/**
 * Whether something that isn't an attack goes with the attacks: it stands in for one ("swap": Breath Weapon, a cantrip
 * with War Magic, a dragon's breath for a Rend) or a Multiattack uses it besides ("use": Frightful Presence).
 */
export function standsIn(profile, action, selections = {}) {
  if (!action || action.kind === "strike" || action.cost?.type !== "action") return "";
  const as = creditHolds(openAttacks(profile, { multi: Boolean(profile?.multi) }), action, selections);
  return as === "swap" || as === "use" ? as : "";
}

/** The extra attack of a second Light weapon: allowed once a turn after attacking with another one. */
export function lightAttack(economy, actor, item) {
  if (!economy?.active || !economy.light || economy.offhand || !item || economy.light === item.id) return null;
  if (!weaponProps(item).has("lgt")) return null;
  const first = actor?.items?.get?.(economy.light);
  const nick = masteryOf(actor, item) === "nick" || masteryOf(actor, first) === "nick";
  return { nick };
}

/** Attacks that come for nothing, once a turn, after attacking: the Cleave mastery, Horde Breaker, Stalker's Flurry. */
function extraWays(economy, actor, action, item, profile) {
  if (!economy?.active || !(economy.attacks > 0) || action?.kind !== "strike") return [];
  const used = new Set(list(economy.extras));
  const ways = [];
  if (item && economy.struck === item.id && !used.has("cleave") && masteryOf(actor, item) === "cleave" && !/^(simpleR|martialR)$/.test(String(item.system?.type?.value ?? ""))) ways.push({ id: "extra:cleave", extra: "cleave", cleave: true, name: "" });
  for (const source of list(profile?.extra)) if (!used.has(source.itemId) && (!source.first || whole(globalThis.game?.combat?.round) <= 1) && (!source.same || economy.struck === item?.id)) ways.push({ id: `extra:${source.itemId}`, extra: source.itemId, name: source.name });
  return ways;
}

/**
 * The ways an attack can be made now, and the one it is made as unless the player picks another:
 *   part      – already paid for: the Attack action's second attack, a Multiattack's claw, Haste's attack
 *   nick      – the Light weapon's extra attack inside the Attack action (Nick mastery)
 *   extra:…   – another attack for nothing, once a turn (the Cleave mastery, Horde Breaker)
 *   action    – the Attack action (or the creature's Multiattack), which then holds the rest of its attacks
 *   bonus     – a bonus action: the Light weapon's extra attack, Martial Arts, Polearm Master…
 *   reaction  – an opportunity attack, or whatever else gives one off your turn
 */
export function attackWays(economy, actor, action, { profile = turnProfile(actor), selections = {} } = {}) {
  const own = action?.cost?.type ?? "action";
  const item = actor?.items?.get?.(action?.itemId) ?? null;
  if (!["action", "bonus", "reaction"].includes(own)) return { ways: [], pick: "own" };
  const held = creditFor(economy, action, selections);
  const light = lightAttack(economy, actor, item);
  const sources = list(profile?.bonus).filter(source => !source.unarmed || action?.unarmed);
  const ways = [];
  if (held) ways.push({ id: "part", credit: held.credit, as: held.as, left: held.credit.left, max: held.credit.max, name: held.credit.name });
  if (light?.nick) ways.push({ id: "nick", offhand: true });
  const extras = extraWays(economy, actor, action, item, profile);
  ways.push(...extras);
  if (!economy || economy.active) ways.push({ id: "action", attacks: openAttacks(profile, { action }).max, left: economy?.actions ?? 1 });
  if (!economy || economy.active) ways.push({ id: "bonus", left: economy?.bonus ?? 1, offhand: Boolean(light), name: light ? "" : sources[0]?.name ?? "", attacks: light ? 1 : sources[0]?.count ?? 1 });
  ways.push({ id: "reaction", left: economy?.reactions ?? 1 });
  let pick;
  if (economy && !economy.active) pick = held ? "part" : "reaction";
  else if (own !== "action") pick = own;
  else if (held) pick = "part";
  else if (light?.nick) pick = "nick";
  else if (extras.length && economy.actions <= 0) pick = extras[0].id;
  else if (economy && economy.actions <= 0 && economy.bonus > 0 && (light || sources.length)) pick = "bonus";
  else pick = "action";
  const chosen = ways.some(way => way.id === selections.as) ? selections.as : pick;
  return { ways, pick: chosen, usual: pick };
}

const MOVES = new Set(["grapple", "shove"]);

/**
 * Settle an action against the turn: what it costs now, and the turn after it. `effects` is what using it changes
 * (features.mjs effectsOfUse): attacks it opens, another action, the Dash.
 * Returns { next, cost, partOf } or null when it can't be paid.
 */
export function settle(economy, { actor, action, selections = {}, cost = action?.cost, effects = {}, profile = turnProfile(actor), enforce = setting("enforceEconomy", true), override = null } = {}) {
  if (!economy) return null;
  const attack = action?.attack ?? action?.kind === "strike";
  const swap = attack ? "" : standsIn(profile, action, selections);
  let paid = { type: cost?.type ?? "free", actions: number(cost?.actions, 1) };
  let partOf = "";
  let next = economySnapshot(economy);
  const isSpellAttack = action?.kind === "spell";
  let castWith = "";
  let opened = null;

  if (override) paid = { type: override.type, actions: 1 };
  else if ((attack && !isSpellAttack) || swap) {
    const { pick, ways } = attackWays(economy, actor, action, { profile, selections });
    if (pick === "part") {
      const held = creditFor(economy, action, selections);
      next.credits = useCredit(next.credits, held.credit.id, held.as, action);
      partOf = held.credit.name;
      paid = { type: "free", actions: 0 };
    } else if (pick === "nick") {
      partOf = T("Nick", null, "Nick");
      paid = { type: "free", actions: 0 };
    } else if (pick.startsWith("extra:")) {
      partOf = ways.find(way => way.id === pick)?.name || T("Cleave", null, "Cleave");
      next.extras = [...next.extras, pick.slice(6)];
      paid = { type: "free", actions: 0 };
    } else if (pick === "action") {
      paid = { type: "action", actions: 1 };
      opened = openAttacks(profile, { action });
    } else if (pick === "bonus" || pick === "reaction") {
      paid = { type: pick, actions: 1 };
      const way = pick === "bonus" ? ways.find(entry => entry.id === "bonus") : null;
      // a bonus action that holds two attacks: the second is paid for
      if (way?.attacks > 1) next.credits = [...next.credits, { id: `bonus:${next.credits.length}`, name: way.name, itemId: "", cost: "bonus", left: way.attacks - 1, max: way.attacks, only: "", parts: [{ count: way.attacks, left: way.attacks - 1, refs: [] }], uses: [], swaps: null }];
    }
    if (attack && economy.active && pick !== "reaction") next.attacks += 1;
    const item = actor?.items?.get?.(action?.itemId);
    if (attack && economy.active && pick !== "reaction" && item) next.struck = String(item.id);
    if (attack && economy.active && item) {
      if (pick === "action" || pick === "bonus") next.shot = [];
      if (weaponProps(item).has("lod") && pick !== "reaction") next.shot = [...next.shot, String(item.id)];
    }
    if (economy.active && ["part", "action"].includes(pick) && action?.kind === "strike" && weaponProps(item).has("lgt") && !next.light) next.light = String(item.id);
    if (pick === "nick" || (pick === "bonus" && lightAttack(economy, actor, item))) next.offhand = true;
  } else {
    const held = creditFor(economy, action, selections);
    if (held && ["action", "bonus"].includes(paid.type)) {
      castWith = held.credit.cost === "bonus" ? "bonus" : "";
      next.credits = useCredit(next.credits, held.credit.id, held.as, action);
      partOf = held.credit.name;
      paid = { type: "free", actions: 0 };
    }
  }

  const after = economyAfter({ ...next, limits: economy.limits }, paid, { enforce });
  if (!after) return null;
  next = after;
  if (opened && opened.max > 0) {
    const credits = next.credits.filter(credit => credit.id !== opened.id);
    next.credits = useCredit([...credits, opened], opened.id, creditHolds(opened, action, selections) || "attack", action);
  }
  if (action?.multiattack && profile.multi) next.credits = [...next.credits.filter(credit => credit.id !== "multiattack"), openAttacks(profile, { multi: true })];

  if (effects.actions) { next.actions += whole(effects.actions); next.maxActions += whole(effects.actions); }
  if (effects.bonus) { next.bonus += whole(effects.bonus); next.maxBonus += whole(effects.bonus); }
  if (effects.dash) next.dash += 1;
  if (effects.disengage) next.disengage = true;
  if (effects.dodge) next.dodge = true;
  if (effects.stood) next.stood = feet(next.stood + effects.stood);
  if (effects.attacks) {
    const count = whole(effects.attacks);
    next.credits = [...next.credits, { id: `use:${action?.itemId ?? action?.id ?? ""}:${next.credits.length}`, name: String(action?.name ?? ""), itemId: String(action?.itemId ?? ""), cost: paid.type, left: count, max: count,
      only: effects.unarmed ? "unarmed" : "", parts: [{ count, left: count, refs: [] }], uses: [], swaps: null }];
  }
  // Quickened Spell: a spell that takes an action goes with the bonus action it took
  if (effects.spells) next.credits = [...next.credits, { id: `use:${action?.itemId ?? action?.id ?? ""}:${next.credits.length}`, name: String(action?.name ?? ""), itemId: String(action?.itemId ?? ""), cost: paid.type, left: 0, max: 0, only: "", parts: [], uses: [{ left: whole(effects.spells), refs: [], spell: "spell" }], swaps: null }];
  if (action?.kind === "spell" && economy.active && selections.slotLevel) next.slot = { level: number(selections.slotLevel), with: castWith || paid.type, name: String(action.name ?? "") };
  // a held action or attack nobody will come back to: Haste's action is gone once the turn has no more of it
  next.credits = next.credits.filter(credit => credit.left > 0 || list(credit.uses).some(use => use.left > 0));
  return { next, cost: paid, partOf };
}

export const isAttackMove = action => MOVES.has(String(action?.actionSlug ?? ""));

/**
 * Why a spell doesn't go with what was already cast this turn, or "". 2024: one spell a turn with a spell slot. 2014:
 * after a bonus action spell, only a cantrip with a casting time of one action. The GM may know better, so it only dims.
 */
export function spellTurnRule(economy, action, { slotLevel = 0 } = {}) {
  if (!economy?.active || action?.kind !== "spell" || !economy.slot) return "";
  if (rulesVersion() === "modern") return slotLevel ? T("OneSlot", { name: economy.slot.name }, `A spell slot is already used this turn (${economy.slot.name}).`) : "";
  if (economy.slot.with === "bonus" && !(action.isCantrip && action.cost?.type === "action")) return T("BonusSpell", { name: economy.slot.name }, `After ${economy.slot.name}, only a cantrip this turn.`);
  if (action.cost?.type === "bonus" && !action.isCantrip) return T("BonusSpell", { name: economy.slot.name }, `After ${economy.slot.name}, only a cantrip this turn.`);
  return "";
}

/** A Loading weapon shoots once an action, bonus action or reaction, however many attacks that holds. Empty when it may. */
export function loadingRule(economy, actor, action, selections = {}) {
  if (!economy?.active || action?.kind !== "strike" || !action.itemId || !list(economy.shot).includes(action.itemId)) return "";
  const item = actor?.items?.get?.(action.itemId);
  if (!item || !weaponProps(item).has("lod") || ignoresLoading(actor.items, item)) return "";
  const { pick } = attackWays(economy, actor, action, { selections });
  return pick === "part" || String(pick).startsWith("extra:") || pick === "nick" ? T("Loading", null, "Loading: one shot an action") : "";
}

/** Standing up from Prone: half your Speed. */
export const standCost = economy => feet(number(economy?.speed) / 2);

/** Whether something the turn already paid for is still to come: more attacks, a Multiattack's breath, a quickened spell. */
export const creditsOpen = economy => list(economy?.credits).some(credit => credit.left > 0 || list(credit.uses).some(use => use.left > 0));

/* ---------- companions ---------- */

/** Give a companion its commands for the turn: its action and bonus action. */
export async function commandCompanion(actor, combat = globalThis.game?.combat) {
  const economy = await ensureCombatEconomy(actor, combat);
  const seat = economy?.combatant;
  if (!seat?.isSeat || !economy.active || economy.commanded || !canUpdateCombatant(seat)) return null;
  const limits = companionLimits(actor, { commanded: true });
  const next = { ...economySnapshot(economy, combat), actions: limits.actions, bonus: limits.bonus, maxActions: limits.actions, maxBonus: limits.bonus, credits: limits.credits, notes: limits.notes, commanded: true };
  await seat.update({ [`flags.${MODULE_ID}.${FLAG}`]: next });
  return getCombatEconomy(actor, combat);
}

/** Take back a companion's commands (an undone Command). */
export async function uncommandCompanion(actor, combat = globalThis.game?.combat) {
  const economy = getCombatEconomy(actor, combat);
  const seat = economy?.combatant;
  if (!seat?.isSeat || !economy.commanded || !canUpdateCombatant(seat)) return null;
  const limits = companionLimits(actor, { commanded: false });
  const next = { ...economySnapshot(economy, combat), actions: limits.actions, bonus: limits.bonus, maxActions: limits.actions, maxBonus: limits.bonus, credits: [], notes: limits.notes, commanded: false };
  await seat.update({ [`flags.${MODULE_ID}.${FLAG}`]: next });
  return getCombatEconomy(actor, combat);
}

/** Exhaustion, slots and the like for the turn's tooltip. */
export const turnNotes = actor => [conditionValue(actor, "exhaustion") ? `${T("Exhaustion", null, "Exhaustion")} ${conditionValue(actor, "exhaustion")}` : ""].filter(Boolean);
export { spellSlots };
