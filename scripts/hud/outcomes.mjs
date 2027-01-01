/**
 * What happens after the composer acts: an attack's result and the damage it calls for, and for anything with an area or
 * a saving throw the creatures in it, their saves and what each one takes. The rolls are dnd5e's and post its own chat
 * cards; this reads them back for the composer.
 */
import { MODULE_ID, number, setting } from "./constants.mjs";
import { abilityLabel, damageFactor, damageIcon, damageLabel, kindOf, list } from "./dnd5e.mjs";
import { activityAt, degreeOf, findActivity, messageMode, rollAttackWith, rollChoices, seesResult, targetDescriptor } from "./execution.mjs";

const L = (key, fallback = key) => { const text = globalThis.game?.i18n?.localize?.(key); return text && text !== key ? text : fallback; };
const P = key => `ARCHUD.ActionHud.DnD.${key}`;
const QUIET = Object.freeze({ configure: false });

export const DEGREES = Object.freeze(["f", "s"]);
export const attackLabel = id => L(P(`Result.Attack.${id ?? "none"}`));
export const saveLabel = id => L(P(`Result.Save.${id ?? "none"}`));

/* ---------- attacks ---------- */

/** The attack as the composer shows it: the total, the d20, and whether it hit the target's Armor Class. */
export function strikeResult(roll, message, { token = null, mode = null, offhand = false, usageId = "", activityId = "" } = {}) {
  if (!roll) return null;
  return {
    total: number(roll.total), d20: roll.dice?.[0]?.total ?? null, degree: seesResult() ? degreeOf(roll) : null,
    messageId: message?.id ?? null, tokenId: token?.id ?? token?.document?.id ?? null,
    mode: mode ?? roll.options?.attackMode ?? null, ability: roll.options?.ability ?? null, ammunition: roll.options?.ammunition ?? null, mastery: roll.options?.mastery ?? null,
    offhand, usageId, activityId, critical: Boolean(roll.isCritical), rolled: null, damage: null
  };
}

/** A check (Hide, Study, Influence) as the composer shows it. A hidden roll stays hidden from players, as its card does. */
export function checkResult(roll, message = null, { dc = null, secret = false, isGM = Boolean(globalThis.game?.user?.isGM) } = {}) {
  if (!roll || (secret && !isGM)) return null;
  const target = Number(dc ?? roll.options?.target);
  const known = Number.isFinite(target) && target > 0;
  return { total: number(roll.total), degree: known ? (number(roll.total) >= target ? "s" : "f") : null, dc: known ? target : null, secret: Boolean(secret), messageId: message?.id ?? null };
}

/** Damage the result calls for: a hit rolls Damage, a critical hit rolls Critical; a miss calls for none. */
export function wantedDamage(result) {
  if (!result) return null;
  if (result.degree === "cs") return "critical";
  if (result.degree === "s" || !result.degree) return "damage";
  return null;
}

/** A hit has to be rolled before attacking again. */
export const mustRollDamage = result => Boolean(result && ["s", "cs"].includes(result.degree) && !result.rolled && !result.noDamage);

/* ---------- damage ---------- */

/** dnd5e rolls damage as one roll per type; the HUD keeps them together with their total. */
export function damageRoll(rolls) {
  const all = list(rolls).filter(Boolean);
  if (!all.length) return null;
  const instances = all.map(roll => ({ type: String(roll.options?.type ?? ""), total: Math.max(0, number(roll.total)), formula: String(roll.formula ?? ""), properties: list(roll.options?.properties), dice: roll.dice ?? [], roll }));
  return { rolls: all, instances, total: instances.reduce((sum, entry) => sum + entry.total, 0), healing: all.every(roll => ["healing", "temphp", "maximum"].includes(roll.options?.type)) };
}

/** Total and split of a damage roll: "9 slashing + 4 fire". */
export function damageSummary(roll) {
  if (!roll) return null;
  const parts = new Map();
  for (const instance of roll.instances ?? []) parts.set(instance.type, (parts.get(instance.type) ?? 0) + number(instance.total));
  return { total: number(roll.total), split: [...parts].map(([type, value]) => `${value} ${type ? damageLabel(type).toLowerCase() : ""}`.trim()).join(" + ") };
}

const tidyFormula = text => String(text ?? "").replace(/\[[^\]]*\]/g, "").replace(/\s*[+-]\s*0(?![\d.d])/g, "").replace(/\s+/g, " ").trim();

/** A damage roll as the result card shows it: each type's formula with its picture and the dice it rolled. */
export async function damageDetail(roll) {
  if (!roll) return null;
  const instances = roll.instances.map(instance => ({
    type: instance.type, label: instance.type ? damageLabel(instance.type) : "", icon: "", img: damageIcon(instance.type), persistent: false, total: instance.total, formula: tidyFormula(instance.formula),
    dice: list(instance.dice).flatMap(die => list(die.results).filter(result => result.active !== false && !result.discarded)
      .map(result => ({ value: number(result.result), faces: number(die.faces), max: number(result.result) === number(die.faces), min: number(result.result) === 1 })))
  }));
  return { instances, many: instances.length > 1, tags: [] };
}

/** Run some work and catch the first chat message it posts that passes `test`. */
export async function withMessage(work, test) {
  let message = null;
  const hooks = globalThis.Hooks;
  const id = hooks?.on?.("createChatMessage", created => { if (!message && test(created)) message = created; });
  try {
    const output = await work();
    return { output, message };
  } finally {
    if (id !== undefined) hooks?.off?.("createChatMessage", id);
  }
}

/** Roll damage with the types picked in the composer where a part has a choice (Flame Tongue, a Chromatic Orb). */
async function withTypes(activity, selections, work) {
  const picks = Object.entries(selections ?? {}).filter(([key, value]) => /^type\d+$/.test(key) && value).map(([key, value]) => [Number(key.slice(4)), String(value)]);
  if (!picks.length || !globalThis.Hooks) return work();
  const id = globalThis.Hooks.on("dnd5e.preRollDamage", config => {
    if (config?.subject !== activity) return;
    for (const [index, type] of picks) {
      const options = config.rolls?.[index]?.options;
      if (options && list(options.types).includes(type)) options.type = type;
    }
  });
  try { return await work(); } finally { globalThis.Hooks.off("dnd5e.preRollDamage", id); }
}

/** Roll an attack's damage (or its critical) with the attack's own mode, ability and ammunition. */
export async function rollStrikeDamage(actor, action, kind, result, selections = {}, targetToken = null) {
  const found = findActivity(actor, action, result?.activityId ? { ...selections, activity: result.activityId } : selections);
  const activity = found ? activityAt(actor, action, selections) ?? found.activity : null;
  if (typeof activity?.rollDamage !== "function") return null;
  const ammunition = result?.ammunition ? actor?.items?.get?.(result.ammunition) : null;
  const target = targetDescriptor(targetToken);
  const rolls = await withTypes(activity, selections, () => activity.rollDamage({
    isCritical: kind === "critical", ...(result?.mode ? { attackMode: result.mode } : {}), ...(result?.ability ? { ability: result.ability } : {}), ...(ammunition ? { ammunition } : {})
  }, { ...QUIET }, { data: { system: { ...(result?.usageId ? { origin: result.usageId } : {}), ...(target ? { targets: [target] } : {}) } } }));
  const roll = damageRoll(rolls);
  return roll ? { roll, message: roll.rolls[0]?.parent ?? null } : null;
}

/** An attack used outside the composer (a macro, the plan): a hit rolls its damage and a critical hit its critical damage. */
export async function rollDamageAfterStrike(actor, action, result, selections = {}) {
  const outcome = result?.outcome;
  const roll = action?.kind === "strike" ? result?.output : outcome?.attackRoll;
  if (!result?.success || !roll || !setting("autoRollStrikeDamage", true)) return null;
  const strike = strikeResult(roll, result.message, { mode: outcome?.mode, usageId: outcome?.usage?.message?.id ?? "" });
  if (!["s", "cs"].includes(strike?.degree)) return null;
  const rolled = await rollStrikeDamage(action.ownerActor ?? actor, action, strike.degree === "cs" ? "critical" : "damage", strike, selections, [...(globalThis.game?.user?.targets ?? [])][0] ?? null);
  return rolled?.message ?? null;
}

/** Roll another of a spell's attacks (the second ray, the next beam). */
export async function rollAnotherAttack(actor, action, selections, targetToken, usageId = "") {
  const activity = activityAt(actor, action, selections);
  const item = actor?.items?.get?.(action?.itemId ?? action?.spellId);
  return activity ? rollAttackWith(actor, { item, activity }, { selections, targetToken, usage: usageId ? { id: usageId } : null }) : null;
}

/* ---------- Heroic Inspiration ---------- */

/** Whether the player can spend Heroic Inspiration to reroll this check: they have it and the roll is theirs. */
export function heroRerollable(messageId, actor) {
  const message = messageId ? globalThis.game?.messages?.get?.(messageId) : null;
  if (!message || actor?.type !== "character" || !actor.system?.attributes?.inspiration || !actor.isOwner) return null;
  if (message.flags?.[MODULE_ID]?.rerolled || !(message.isAuthor || globalThis.game?.user?.isGM)) return null;
  return { left: 1 };
}

/** Spend Heroic Inspiration: roll the same roll again and post it; resolves to the new roll and its message. */
export async function rerollWithInspiration(messageId, actor) {
  const message = globalThis.game?.messages?.get?.(messageId);
  const old = message?.rolls?.[0];
  if (!old || !actor?.system?.attributes?.inspiration) return null;
  const roll = await old.reroll();
  await actor.update({ "system.attributes.inspiration": false });
  const data = message.toObject();
  delete data._id;
  delete data.timestamp;
  const Message = globalThis.ChatMessage?.implementation ?? globalThis.ChatMessage;
  const created = await Message.create({ ...data, rolls: [roll], flavor: [data.flavor, L("ARCHUD.ActionHud.DnD.Inspiration", "Heroic Inspiration")].filter(Boolean).join(" · "), flags: { ...(data.flags ?? {}), [MODULE_ID]: { ...(data.flags?.[MODULE_ID] ?? {}), rerolled: messageId } } });
  if (message.isOwner || message.isAuthor) await message.setFlag?.(MODULE_ID, "rerolled", true).catch?.(() => {});
  return created ? { roll: created.rolls?.[0] ?? roll, message: created } : null;
}

/* ---------- saves, areas, damage and healing ---------- */

/** What an activity makes its targets do: the abilities they can save with, the DC, and what a success leaves. */
export function saveOf(activity) {
  if (kindOf(activity) !== "save") return null;
  const abilities = list(activity.save?.ability);
  const dc = number(activity.save?.dc?.value);
  return abilities.length ? { abilities, dc, onSave: String(activity.damage?.onSave ?? "half") } : null;
}

export const rollsDamage = activity => Boolean(activity && (["attack", "damage", "save"].includes(kindOf(activity)) ? list(activity.damage?.parts).length || (kindOf(activity) === "attack" && activity.item?.type === "weapon") : kindOf(activity) === "heal"));
export const activityHeals = activity => kindOf(activity) === "heal" || (list(activity?.damage?.parts).length > 0 && list(activity.damage.parts).every(part => list(part.types).some(type => ["healing", "temphp"].includes(type))));

/** The area an activity covers ("20 ft sphere"), or null. */
export function areaOf(activity) {
  const template = activity?.target?.template;
  if (!template?.type || !number(template.size)) return null;
  const units = String(template.units || "ft");
  return { type: String(template.type), size: number(template.size), width: number(template.width), units, count: Math.max(1, number(template.count, 1)) };
}

/** An activity's damage or healing at its level ("8d6 fire + 1d4 cold"), as dnd5e works it out. */
export function damageText(activity) {
  const labels = list(activity?.labels?.damage ?? activity?.labels?.damages);
  if (labels.length) return labels.map(entry => ({ formula: String(entry.formula ?? "").replace(/\s+/g, ""), type: String(entry.damageType ?? ""), label: String(entry.label ?? "") }));
  const healing = activity?.healing;
  if (kindOf(activity) === "heal" && healing) return [{ formula: String(healing.formula ?? "").replace(/\s+/g, ""), type: list(healing.types)[0] ?? "healing", label: "" }];
  return [];
}

/** Place an activity's area with dnd5e's own placement; resolves to the regions it made. */
export async function placeActivityArea(activity) {
  const Placement = globalThis.dnd5e?.canvas?.TemplatePlacement;
  if (!areaOf(activity) || typeof Placement?.fromActivity !== "function") return null;
  try {
    const regions = list(await Placement.fromActivity(activity));
    return regions.length ? regions : null;
  } catch (error) {
    console.warn(`${MODULE_ID} | Couldn't place ${activity?.item?.name}'s area`, error);
    return null;
  }
}

/**
 * Tokens inside placed regions, worked out from where they stand now: a region's own list is filled by the GM's window
 * after the region is made, so it can be late, and it stays empty while no GM is connected.
 */
export function regionTokens(regionIds) {
  const scene = globalThis.canvas?.scene;
  const found = new Map();
  const inside = region => list(scene?.tokens).filter(token => {
    if (typeof token.testInsideRegion !== "function") return region.tokens?.has?.(token);
    try { return token.testInsideRegion(region); } catch { return region.tokens?.has?.(token); }
  });
  for (const id of [regionIds].flat().filter(Boolean)) {
    const region = scene?.regions?.get?.(id);
    for (const document of region ? inside(region) : []) {
      const token = document.object ?? document;
      if (token?.actor) found.set(token.id ?? document.id, token);
    }
  }
  return [...found.values()];
}

/** Make those tokens your targets, so dnd5e's card, saves and damage use them too. */
export function targetTokens(tokens) {
  const ids = tokens.map(token => token.id ?? token.document?.id).filter(Boolean);
  try {
    if (typeof globalThis.canvas?.tokens?.setTargets === "function") return globalThis.canvas.tokens.setTargets(ids, { mode: "replace" });
    if (typeof globalThis.game?.user?.updateTokenTargets === "function") return globalThis.game.user.updateTokenTargets(ids);
  } catch (error) {
    console.warn(`${MODULE_ID} | Couldn't target the creatures in the area`, error);
  }
  return null;
}

/**
 * Whether the creature on this token made the roll. Unlinked tokens of one creature share its actor id, so only their
 * token tells them apart; a linked creature is the same one whichever of its tokens (or none) the roll came from.
 */
function rolledBy(message, token) {
  const speaker = message.speaker ?? {};
  return speaker.token === (token.id ?? token.document?.id) || (!token.actor?.isToken && Boolean(speaker.actor) && speaker.actor === token.actor?.id);
}

/**
 * The save rolls in chat that answer this use, by token id (whoever rolled them; the latest counts). A roll made without
 * the card it answers, from the sheet or the HUD, counts when it came after the use, is one of the abilities asked for
 * and no roll linked to the card has answered it.
 */
export function saveRolls(usageId, tokens, { dc = 0, since = 0, abilities = null, messages = [...(globalThis.game?.messages?.contents ?? globalThis.game?.messages ?? [])].slice(-80) } = {}) {
  const found = new Map();
  for (const message of messages) {
    if (message?.type !== "save") continue;
    const origin = message.system?.origin?.id ?? message.system?.origin ?? "";
    if (usageId ? origin && origin !== usageId : false) continue;
    if (!origin && number(message.timestamp) < since) continue;
    if (!origin && abilities?.length && message.system?.ability && !abilities.includes(message.system.ability)) continue;
    const roll = message.rolls?.[0];
    if (!roll) continue;
    const target = Number(roll.options?.target ?? dc);
    const passed = message.system?.forceSuccess || message.system?.resisted || (Number.isFinite(target) && number(roll.total) >= target);
    for (const token of tokens) {
      const id = token.id ?? token.document?.id;
      if (rolledBy(message, token) && (origin || !found.get(id)?.linked)) found.set(id, { message, linked: Boolean(origin), degree: passed ? "s" : "f", total: number(roll.total) });
    }
  }
  return found;
}

/** Each target's save against this use: "s" or "f". */
export const savesFromChat = (usageId, tokens, options = {}) => Object.fromEntries([...saveRolls(usageId, tokens, options)].map(([id, entry]) => [id, entry.degree]));

/** The bonus an activity gives its save, as a formula with the activity's own numbers in it. */
export function saveBonus(activity) {
  const Roll = globalThis.CONFIG?.Dice?.BasicRoll;
  if (!activity?.save?.bonus || !Roll?.replaceFormulaData) return "";
  return String(Roll.replaceFormulaData(activity.save.bonus, activity.getRollData(), { missing: 0 }) ?? "");
}

/**
 * Roll a target's save from the composer or its player's prompt, linked to the card it answers and with the bonus the
 * activity gives the save, as the card's own button rolls it.
 */
export async function rollTargetSave(token, ability, dc, { usageId = "", activity = null, bonus = "", config = {}, options = {} } = {}) {
  const actor = token?.actor;
  if (typeof actor?.rollSavingThrow !== "function") return null;
  try {
    const speaker = globalThis.ChatMessage?.getSpeaker?.({ actor, token: token.document ?? token });
    const Roll = globalThis.CONFIG?.Dice?.BasicRoll;
    const added = bonus || saveBonus(activity);
    const extra = added && Roll?.constructParts ? Roll.constructParts({ activityBonus: added }) : null;
    return await actor.rollSavingThrow({ ability, target: number(dc), ...config, ...(extra?.parts?.length ? { rolls: [extra] } : {}) }, { ...QUIET },
      { ...options, data: { ...(speaker ? { speaker } : {}), system: usageId ? { origin: usageId } : {} } });
  } catch (error) {
    console.warn(`${MODULE_ID} | Couldn't roll ${token?.name}'s save`, error);
    return null;
  }
}

/** Of the abilities a creature may save with, its best. Advantage or disadvantage counts as 5 either way, as it does for passive scores. */
export function bestSave(actor, abilities) {
  const worth = id => {
    const save = actor?.system?.abilities?.[id]?.save;
    return number(save?.value) + 5 * Math.sign(number(save?.roll?.mode));
  };
  return [...abilities].sort((a, b) => worth(b) - worth(a))[0];
}
export const saveName = ability => abilityLabel(ability);

/** Roll an activity's damage or healing once for everyone it affects. */
export async function rollActivityDamage(activity, { usageId = "", tokens = [], selections = {} } = {}) {
  if (typeof activity?.rollDamage !== "function") return null;
  const targets = tokens.map(targetDescriptor).filter(Boolean);
  try {
    const choices = rollChoices(selections);
    const rolls = await activity.rollDamage(choices.rolls ? { rolls: choices.rolls } : {}, { ...QUIET }, { ...messageMode(selections), data: { system: { ...(usageId ? { origin: usageId } : {}), ...(targets.length ? { targets } : {}) } } });
    const roll = damageRoll(rolls);
    return roll ? { roll, message: roll.rolls[0]?.parent ?? null } : null;
  } catch (error) {
    console.warn(`${MODULE_ID} | Couldn't roll ${activity?.item?.name}'s damage`, error);
    return null;
  }
}

/** What a save leaves of the damage: all on a failure; half, none or all on a success. */
export function saveMultiplier(degree, onSave = "half") {
  if (degree !== "s" && degree !== "cs") return 1;
  return { half: 0.5, none: 0, full: 1 }[onSave] ?? 0.5;
}

/**
 * What one target takes: the roll after its save, then its resistances, vulnerabilities and immunities (dnd5e's order:
 * the save first, each part rounded down). The GM sees those; players see the total before them.
 */
export function damageForTarget(token, roll, degree, { onSave = "", heals = false, showTraits = Boolean(globalThis.game?.user?.isGM) } = {}) {
  if (!roll) return null;
  const multiplier = onSave ? saveMultiplier(degree, onSave) : 1;
  let total = 0;
  for (const instance of roll.instances ?? []) {
    let value = number(instance.total) * multiplier;
    if (showTraits && !heals && token?.actor) value *= damageFactor(token.actor, instance.type, instance.properties);
    total += Math.trunc(value);
  }
  return total;
}
