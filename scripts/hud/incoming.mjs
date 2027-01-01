/**
 * Damage waiting on the creature it hit. A damage roll that hits one creature is kept on that creature
 * (flags.archud-5e.incoming, keyed by the damage message's id) until it's applied: by that creature's owner from the
 * flag on their portrait, by the attacker from their result card, or from dnd5e's own damage tray. dnd5e says when it has
 * been applied, and that clears the entry. With Automation's Apply damage automatically on, a hit's damage is applied as
 * it's rolled instead of waiting.
 *
 * One window writes these entries: the active GM's leading window, or, with no GM here, the window of the player who
 * rolled the damage when they own the creature it hit. The GM's damage queue lists every hit waiting in the scene.
 */
import { MODULE_ID, number, setting } from "./constants.mjs";
import { resultsVisible } from "./chat.mjs";
import { APPLIED, APPLY_KINDS, applyRoll, dropEntry, speakerActor } from "./damage-relay.mjs";
import { damageLabel, list, playersCanSeeName } from "./dnd5e.mjs";
import { attackLabel } from "./outcomes.mjs";
import { isLeadWindow } from "./windows.mjs";

const FLAG = "incoming";
const L = key => globalThis.game?.i18n?.localize?.(key) ?? key;
const F = (key, data) => globalThis.game?.i18n?.format?.(key, data) ?? key;
const P = key => `ARCHUD.ActionHud.Incoming.${key}`;
const word = (key, fallback) => { const text = L(key); return text && text !== key ? text : fallback; };
const sameRef = (a, b) => Boolean(a && b && String(a) === String(b));

function resolve(ref) {
  if (!ref) return null;
  try { return globalThis.fromUuidSync?.(ref) ?? null; } catch { return null; }
}

/** The one creature a damage message hit and its token, from the targets dnd5e keeps on it. */
export function damageTarget(message) {
  if (message?.type !== "damage" || !message.rolls?.length) return null;
  const targets = list(message.system?.targets);
  if (targets.length !== 1) return null;
  const tokenDocument = resolve(targets[0].token);
  const actor = tokenDocument?.actor ?? resolve(targets[0].actor);
  if (!actor) return null;
  return { actor, tokenDocument: tokenDocument ?? actor.getActiveTokens?.(true, true)?.[0] ?? null };
}

const originOf = message => String(message?.system?.origin?.id ?? message?.system?.origin ?? "");

/** The attack roll a damage message followed: the latest attack from the same use before it. */
export function attackFor(message, { messages = globalThis.game?.messages } = {}) {
  const origin = originOf(message);
  if (!origin) return null;
  const all = messages?.contents ?? [...(messages?.values?.() ?? [])];
  const until = all.findIndex(entry => entry?.id === message.id);
  const attacks = all.slice(0, until < 0 ? undefined : until).filter(entry => entry?.type === "attack" && originOf(entry) === origin);
  const target = list(message.system?.targets)[0]?.token;
  return attacks.findLast?.(entry => !target || list(entry.system?.targets).some(hit => hit.token === target)) ?? attacks.at(-1) ?? null;
}

/** Whether that attack hit: "cs" a critical hit, "s", "f"; null when it isn't known (no attack, or no Armor Class). */
export function attackDegree(attack, message = null) {
  const roll = attack?.rolls?.[0];
  if (!roll) return null;
  if (roll.isCritical) return "cs";
  if (roll.isFumble) return "f";
  const target = list(message?.system?.targets)[0]?.token;
  const ac = Number(list(attack.system?.targets).find(hit => hit.token === target)?.ac ?? list(attack.system?.targets)[0]?.ac ?? roll.options?.target);
  return Number.isFinite(ac) ? (number(roll.total) >= ac ? "s" : "f") : null;
}

/**
 * Whether a damage message should wait on the creature it hit: one target, not the roller itself, and not from an attack
 * that missed (damage rolled by hand after a miss stays with the attacker's card).
 */
export function waitsOnTarget(message, { messages = globalThis.game?.messages } = {}) {
  const hit = damageTarget(message);
  if (!hit) return null;
  if (attackDegree(attackFor(message, { messages }), message) === "f") return null;
  const roller = speakerActor(message);
  if (roller && sameRef(roller.uuid, hit.actor.uuid)) return null;
  return hit;
}

/** Whether this window writes the entries for this message: the active GM's leading window, else the roller's. */
export function writesFor(message, actor, { game = globalThis.game, lead = isLeadWindow } = {}) {
  const gm = game?.users?.activeGM ?? null;
  if (gm) return gm.id === game.user?.id && lead();
  return Boolean(message?.isAuthor && actor?.isOwner) && lead();
}

/** The damage messages waiting on a creature, oldest first; ones that are gone from the log are left out. */
export function waiting(actor, { messages = globalThis.game?.messages, hidden = null } = {}) {
  const entries = actor?.flags?.[MODULE_ID]?.[FLAG];
  if (!entries || typeof entries !== "object") return [];
  return Object.entries(entries)
    .filter(([, entry]) => entry)
    .map(([id, entry]) => ({ id, at: number(entry?.at), message: messages?.get?.(id) ?? null }))
    .filter(entry => entry.message && !hidden?.has?.(entry.id))
    .sort((a, b) => a.at - b.at);
}

/** What a hit's card says about it: who made it with what, the attack's result and total, and the damage. */
function hitDetail(message, { messages = globalThis.game?.messages, user = globalThis.game?.user } = {}) {
  const shown = resultsVisible(message);
  const attack = shown ? attackFor(message, { messages }) : null;
  const degree = shown ? attackDegree(attack, message) : null;
  const attacker = message.getAssociatedToken?.() ?? null;
  const roller = speakerActor(message);
  const nameShown = user?.isGM || !attacker || playersCanSeeName(attacker);
  const item = message.getAssociatedItem?.() ?? null;
  const total = message.rolls.reduce((sum, roll) => sum + Math.max(0, number(roll.total)), 0);
  const types = [...new Set(message.rolls.map(roll => roll.options?.type).filter(Boolean))].map(type => damageLabel(type).toLowerCase()).join(", ");
  return {
    img: attacker?.texture?.src ?? roller?.img ?? "", by: nameShown ? attacker?.name || roller?.name || "" : "", item: String(item?.name ?? message.system?.item?.name ?? ""),
    degree: degree ?? "", degLabel: degree ? attackLabel(degree) : "", attack: attack?.rolls?.[0] ? String(number(attack.rolls[0].total)) : "",
    total: String(total), types
  };
}

/** Damage, Half and Double. */
function applyButtons(apply = "applyIncoming") {
  return APPLY_KINDS.map(entry => ({
    kind: entry.kind, action: apply, multiplier: entry.multiplier, suggested: entry.multiplier === 1,
    label: word(entry.label, entry.kind), tooltip: word(entry.tip, entry.kind), icon: entry.icon ?? "", img: entry.img ?? ""
  }));
}

/**
 * What the hero column shows for the damage waiting on its creature: the flag (the first hit's damage and how many
 * wait) and, while it's open, the card for the first hit. Null when nothing waits or the user doesn't own the creature.
 */
export function incomingView(actor, { open = false, hidden = null, messages = globalThis.game?.messages, user = globalThis.game?.user } = {}) {
  if (!actor?.isOwner) return null;
  const list = waiting(actor, { messages, hidden });
  if (!list.length) return null;
  const first = list[0];
  const total = String(first.message.rolls.reduce((sum, roll) => sum + Math.max(0, number(roll.total)), 0));
  const count = list.length;
  const view = { id: first.id, count, more: count > 1, total, open: Boolean(open), flagLabel: F(P("FlagLabel"), { total }) };
  if (!open) return view;
  const detail = hitDetail(first.message, { messages, user });
  return {
    ...view,
    card: {
      img: detail.img, from: detail.item || detail.by || L(P("Damage")),
      of: count > 1 ? F(P("Of"), { index: 1, count }) : "",
      degree: detail.degree, degLabel: detail.degLabel, attack: detail.attack,
      total, buttons: applyButtons()
    }
  };
}

/** The creatures hits can wait on: the viewed scene's tokens and the combat's creatures, each once. */
function queueActors({ scene = globalThis.canvas?.scene ?? globalThis.game?.scenes?.viewed ?? null, combat = globalThis.game?.combat ?? null } = {}) {
  const seen = new Map();
  const add = (actor, tokenDocument) => {
    const key = actor?.uuid ?? actor?.id;
    if (key && !seen.has(key)) seen.set(key, { actor, tokenDocument: tokenDocument ?? null });
  };
  for (const token of scene?.tokens ?? []) add(token.actor, token);
  for (const combatant of combat?.combatants ?? []) add(combatant.actor, combatant.token);
  return [...seen.values()];
}

/**
 * The GM's damage queue: every hit waiting on any creature in the scene or the combat, oldest first, each with what its
 * card says and its buttons. Hits taken from the queue in this window stay out until their entry clears.
 */
export function queueEntries({ hidden = null, messages = globalThis.game?.messages, user = globalThis.game?.user, scene, combat } = {}) {
  const rows = [];
  for (const { actor, tokenDocument } of queueActors({ scene, combat })) {
    for (const entry of waiting(actor, { messages, hidden })) {
      const { img: fromImg, ...detail } = hitDetail(entry.message, { messages, user });
      rows.push({
        id: entry.id, at: entry.at, actor: actor.uuid ?? "", name: tokenDocument?.name || actor.name || "", img: actor.img || tokenDocument?.texture?.src || "",
        fromImg, ...detail, buttons: applyButtons("applyQueued")
      });
    }
  }
  return rows.sort((a, b) => a.at - b.at);
}

/** Keep a damage message on the creature it hit, or apply it now with Apply damage automatically on. */
export async function queueDamage(message, { game = globalThis.game, lead = isLeadWindow } = {}) {
  const hit = waitsOnTarget(message, { messages: game?.messages });
  if (!hit || !writesFor(message, hit.actor, { game, lead })) return false;
  const degree = attackDegree(attackFor(message, { messages: game?.messages }), message);
  if (setting("autoApplyDamage", false) && ["s", "cs"].includes(degree)) return applyRoll({ actor: hit.actor, tokenDocument: hit.tokenDocument, message });
  await hit.actor.setFlag(MODULE_ID, `${FLAG}.${message.id}`, { at: Date.now() });
  return true;
}

/** dnd5e applied a damage message to a creature (from the HUD, its damage tray or anywhere else): it no longer waits. */
export async function settleDamage(actor, message) {
  if (!message?.id || !actor?.isOwner || !actor.flags?.[MODULE_ID]?.[FLAG]?.[message.id]) return false;
  await dropEntry(actor, FLAG, message.id);
  return true;
}

/** Take a hit off the creature without applying it (its owner, or the GM). */
export async function dismissIncoming(actor, id) {
  if (!actor?.isOwner || !id || !actor.flags?.[MODULE_ID]?.[FLAG]?.[id]) return false;
  await dropEntry(actor, FLAG, id);
  return true;
}

/** Apply a waiting hit from its owner's card. Resolves true once dnd5e has applied it. */
export async function applyIncoming(actor, id, { multiplier = 1, messages = globalThis.game?.messages } = {}) {
  const entry = waiting(actor, { messages }).find(item => item.id === id);
  if (!entry || !actor.isOwner) return false;
  const applied = await applyRoll({ actor, multiplier, message: entry.message });
  if (applied) await settleDamage(actor, entry.message);
  return applied;
}

/** When a combat ends, the hits still waiting on its creatures go with it, and what was applied to them (there's no undo left to give it back). */
export async function clearForCombat(combat, { game = globalThis.game, lead = isLeadWindow } = {}) {
  const gm = game?.users?.activeGM ?? null;
  if (!gm || gm.id !== game.user?.id || !lead()) return;
  for (const combatant of combat?.combatants ?? []) {
    const actor = combatant.actor;
    for (const flag of [FLAG, APPLIED]) if (actor?.flags?.[MODULE_ID]?.[flag]) await actor.unsetFlag(MODULE_ID, flag);
  }
}

export function registerIncoming() {
  const hooks = globalThis.Hooks;
  const fail = error => console.error(`${MODULE_ID} | incoming damage`, error);
  hooks.on("createChatMessage", message => { if (message?.type === "damage") queueDamage(message).catch(fail); });
  hooks.on("dnd5e.applyDamage", (actor, amount, options) => { settleDamage(actor, options?.originatingMessage ?? null).catch(fail); });
  hooks.on("deleteCombat", combat => { clearForCombat(combat).catch(error => console.error(`${MODULE_ID} | incoming damage`, error)); });
}
