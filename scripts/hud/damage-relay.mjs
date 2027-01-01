/**
 * Apply damage for players. A player may change only the creatures they own, so the Apply buttons of a creature they
 * don't own ask the active GM: the GM's leading window applies the damage message's roll, as dnd5e's own damage tray
 * does, and answers. A GM, or a player applying to their own creature, applies it straight away. Taking damage back when
 * its action is undone goes the same way.
 */
import { MODULE_ID, number } from "./constants.mjs";
import { hitPoints, list } from "./dnd5e.mjs";
import { isLeadWindow } from "./windows.mjs";

const SOCKET = `module.${MODULE_ID}`;
const WAIT = 15_000;
const waiting = new Map(); // request id -> settle(answer)

const token = id => globalThis.canvas?.tokens?.get?.(id) ?? null;

/** Whether this user owns the creature on this token (a GM owns them all). */
export function ownsTarget(tokenId, { user = globalThis.game?.user } = {}) {
  if (!tokenId) return false;
  if (user?.isGM) return true;
  return Boolean(token(tokenId)?.actor?.isOwner);
}

/** Whether this user can apply damage to this token: their own creature, or any creature while a GM is here to apply it. */
export function canApplyTo(tokenId, { user = globalThis.game?.user, users = globalThis.game?.users } = {}) {
  if (!tokenId) return false;
  if (user?.isGM) return true;
  const actor = token(tokenId)?.actor;
  if (!actor) return false;
  return Boolean(actor.isOwner || users?.activeGM);
}

/** The apply buttons a damage card shows: the whole roll, half of it (a save, Uncanny Dodge), double. */
export const APPLY_KINDS = Object.freeze([
  { kind: "full", multiplier: 1, label: "ARCHUD.ActionHud.DnD.Apply.full", tip: "ARCHUD.ActionHud.DnD.Apply.fullTip", icon: "fa-solid fa-heart-crack" },
  { kind: "half", multiplier: 0.5, label: "ARCHUD.ActionHud.DnD.Apply.half", tip: "ARCHUD.ActionHud.DnD.Apply.halfTip", icon: "fa-solid fa-circle-half-stroke" },
  { kind: "double", multiplier: 2, label: "ARCHUD.ActionHud.DnD.Apply.double", tip: "ARCHUD.ActionHud.DnD.Apply.doubleTip", icon: "fa-solid fa-angles-up" }
]);

/** A damage roll as dnd5e's applyDamage takes it: each type's amount, with what the weapon is made of. */
export function damagesOf(rolls) {
  return list(rolls?.rolls ?? rolls).filter(roll => Number.isFinite(Number(roll?.total))).map(roll => ({
    value: Math.max(0, number(roll.total)), type: String(roll.options?.type ?? ""), properties: new Set(list(roll.options?.properties))
  }));
}

/**
 * Apply a roll to a creature with dnd5e's own applyDamage: its resistances, vulnerabilities, immunities, temporary Hit
 * Points and concentration. `multiplier` is a share of it (Half, Double); healing heals whatever the number's sign.
 */
export async function applyRoll({ roll, tokenDocument, actor = tokenDocument?.actor, multiplier = 1, message = null }) {
  if (!actor || typeof actor.applyDamage !== "function") return false;
  const damages = damagesOf(roll ?? message?.rolls);
  if (!damages.length) return false;
  await actor.applyDamage(damages, { multiplier: Math.abs(Number(multiplier) || 1), ...(message ? { originatingMessage: message } : {}) });
  return true;
}

/* ---------- what was applied, to be able to take it back ---------- */

export const APPLIED = "applied";

/**
 * Take one entry out of a list kept in a creature's flags. Foundry doesn't tell the open windows about a single entry
 * deleted from an unlinked token's flags, so there the entry is emptied instead; an empty entry counts as gone.
 */
export const dropEntry = (actor, list, id) => (actor.isToken ? actor.setFlag(MODULE_ID, `${list}.${id}`, null) : actor.unsetFlag(MODULE_ID, `${list}.${id}`));
const KEEP = 12;
const pending = new WeakMap();

/**
 * dnd5e says before and after it changes Hit Points, whoever applied the damage (the HUD, its damage tray, another
 * module). What each damage message took is kept on the creature, so undoing the action gives it back.
 */
export function noteBefore(actor, updates, options) {
  const message = options?.originatingMessage ?? options?.origin ?? null;
  if (!message?.id || !actor) return;
  const hp = actor.system?.attributes?.hp ?? {};
  const after = key => updates?.[`system.attributes.hp.${key}`] ?? hp[key];
  pending.set(actor, { id: message.id, value: number(hp.value) - number(after("value")), temp: number(hp.temp) - number(after("temp")), tempmax: number(hp.tempmax) - number(after("tempmax")) });
}
export async function noteAfter(actor) {
  const taken = pending.get(actor);
  pending.delete(actor);
  if (!taken || !actor.isOwner || !(taken.value || taken.temp || taken.tempmax)) return null;
  const { id, ...amounts } = taken;
  const known = actor.flags?.[MODULE_ID]?.[APPLIED] ?? {};
  const before = known[id] ?? { value: 0, temp: 0, tempmax: 0 };
  await actor.setFlag(MODULE_ID, `${APPLIED}.${id}`, { value: before.value + amounts.value, temp: before.temp + amounts.temp, tempmax: before.tempmax + amounts.tempmax, at: Date.now() });
  const old = Object.entries(known).filter(([key, entry]) => entry && key !== id).sort((a, b) => number(b[1].at) - number(a[1].at)).slice(KEEP - 1);
  for (const [key] of old) await dropEntry(actor, APPLIED, key);
  return id;
}

/**
 * A player asks the GM to apply a damage message to a creature. Resolves true once the GM has applied it, false if no
 * GM is here, the GM couldn't, or no answer came.
 */
export function requestApply({ messageId, tokenId, multiplier = 1 }) {
  const game = globalThis.game;
  const target = token(tokenId);
  if (!game?.socket || !game.users?.activeGM || !messageId || !target) return Promise.resolve(false);
  const id = globalThis.foundry?.utils?.randomID?.(16) ?? Math.random().toString(36).slice(2, 18);
  return new Promise(resolve => {
    const timer = setTimeout(() => { waiting.delete(id); resolve(false); }, WAIT);
    waiting.set(id, ok => { clearTimeout(timer); waiting.delete(id); resolve(Boolean(ok)); });
    game.socket.emit(SOCKET, {
      type: "applyDamage", id, user: game.user.id, messageId, multiplier: Number(multiplier) || 1,
      sceneId: target.document?.parent?.id ?? globalThis.canvas?.scene?.id ?? null, tokenId
    });
  });
}

/** Whether this player may have the GM apply this message: they rolled it, or they own the creature that did. */
export function mayRequest(message, user) {
  if (!message || !user) return false;
  if ((message.author?.id ?? message.user?.id) === user.id) return true;
  return Boolean(speakerActor(message)?.testUserPermission?.(user, "OWNER"));
}

/** The creature a chat message is about. */
export const speakerActor = message => message?.getAssociatedActor?.() ?? globalThis.ChatMessage?.getSpeakerActor?.(message?.speaker) ?? globalThis.game?.actors?.get?.(message?.speaker?.actor) ?? null;

/* ---------- taking damage back when its action is undone ---------- */

const listOf = messages => messages?.contents ?? [...(messages?.values?.() ?? [])];
const originOf = message => String(message?.system?.origin?.id ?? message?.system?.origin ?? "");

/** The damage and healing rolled for an action: the rolls linked to the card it was used from. */
export function damageRolledFor(actor, { usageId = "", messageId = "", messages = globalThis.game?.messages } = {}) {
  const from = new Set([usageId, messageId].filter(Boolean));
  if (!from.size) return [];
  return listOf(messages).filter(message => ["damage", "healing"].includes(message?.type) && from.has(originOf(message)));
}

/** Every creature a damage message was applied to, on any scene: the GM may be looking at another one than the player. */
function hitActors(id) {
  const seen = new Map();
  const add = actor => { if (actor?.flags?.[MODULE_ID]?.[APPLIED]?.[id]) seen.set(actor.uuid ?? actor.id, actor); };
  for (const scene of globalThis.game?.scenes ?? []) {
    for (const token of scene.tokens ?? []) if (!token.actorLink && token.delta?.flags?.[MODULE_ID]?.[APPLIED]?.[id]) add(token.actor);
  }
  for (const actor of globalThis.game?.actors ?? []) add(actor);
  return [...seen.values()];
}

/**
 * Take back what damage messages did: the Hit Points and temporary Hit Points each creature lost (or gained, for
 * healing), and any hit still waiting on a creature (incoming.mjs). Only what this user may change; returns the
 * creatures' names and whether anything was left for the GM.
 */
export async function revertDamage(ids, { messages = globalThis.game?.messages } = {}) {
  const names = [];
  let left = false;
  for (const id of ids) {
    const message = messages?.get?.(id);
    for (const target of list(message?.system?.targets)) {
      const hit = globalThis.fromUuidSync?.(target.token ?? "", { strict: false })?.actor ?? globalThis.fromUuidSync?.(target.actor ?? "", { strict: false }) ?? null;
      if (!hit?.flags?.[MODULE_ID]?.incoming?.[id]) continue;
      if (hit.isOwner) await dropEntry(hit, "incoming", id);
      else left = true;
    }
    for (const creature of hitActors(id)) {
      if (!creature.isOwner) { left = true; continue; }
      const taken = creature.flags[MODULE_ID][APPLIED][id];
      const hp = creature.system?.attributes?.hp ?? {};
      const max = hitPoints(creature).max || Infinity;
      await creature.update({
        "system.attributes.hp.value": Math.max(0, Math.min(max, number(hp.value) + number(taken.value))),
        "system.attributes.hp.temp": Math.max(0, number(hp.temp) + number(taken.temp)),
        ...(number(taken.tempmax) ? { "system.attributes.hp.tempmax": number(hp.tempmax) + number(taken.tempmax) } : {})
      });
      await dropEntry(creature, APPLIED, id);
      if (!names.includes(creature.name)) names.push(creature.name);
    }
  }
  return { names, left };
}

/**
 * Take back an undone action's damage: this window does what it may; the rest (a creature or card the player can't
 * change) goes to the GM. Resolves to the names of the creatures whose damage was taken back.
 */
export async function undoDamage(ids) {
  const game = globalThis.game;
  if (!ids?.length) return [];
  const own = await revertDamage(ids);
  if (!own.left || game?.user?.isGM || !game?.socket || !game.users?.activeGM) return own.names;
  const id = globalThis.foundry?.utils?.randomID?.(16) ?? Math.random().toString(36).slice(2, 18);
  const more = await new Promise(resolve => {
    const timer = setTimeout(() => { waiting.delete(id); resolve([]); }, WAIT);
    waiting.set(id, names => { clearTimeout(timer); waiting.delete(id); resolve(Array.isArray(names) ? names : []); });
    game.socket.emit(SOCKET, { type: "revertDamage", id, user: game.user.id, ids });
  });
  return [...new Set([...own.names, ...more])];
}

/** The GM's side: the active GM's leading window applies a player's request and answers it. */
export async function hearDamageRequest(data, { game = globalThis.game, lead = isLeadWindow } = {}) {
  if (data?.type === "applyDamageDone" || data?.type === "revertDamageDone") {
    if (data.user === game?.user?.id) waiting.get(data.id)?.(data.type === "revertDamageDone" ? data.names : data.ok);
    return;
  }
  if (!game?.user?.isGM || game.users?.activeGM?.id !== game.user.id || !lead()) return;
  if (data?.type === "revertDamage") {
    const answer = names => game.socket?.emit(SOCKET, { type: "revertDamageDone", id: data.id, user: data.user, names });
    try {
      const user = game.users.get(data.user);
      const ids = (Array.isArray(data.ids) ? data.ids : []).filter(id => mayRequest(game.messages?.get(id), user));
      answer(ids.length ? (await revertDamage(ids, { messages: game.messages })).names : []);
    } catch (error) {
      console.error(`${MODULE_ID} | Couldn't take back a player's damage`, error);
      answer([]);
    }
    return;
  }
  if (data?.type !== "applyDamage") return;
  const answer = ok => game.socket?.emit(SOCKET, { type: "applyDamageDone", id: data.id, user: data.user, ok: Boolean(ok) });
  try {
    const user = game.users.get(data.user);
    const message = game.messages?.get(data.messageId);
    const tokenDocument = game.scenes?.get(data.sceneId)?.tokens?.get(data.tokenId) ?? null;
    if (!user || !message?.rolls?.length || !tokenDocument?.actor || !mayRequest(message, user)) return answer(false);
    const multiplier = Number(data.multiplier);
    if (![1, 0.5, 2, -1].includes(multiplier)) return answer(false);
    answer(await applyRoll({ tokenDocument, multiplier, message }));
  } catch (error) {
    console.error(`${MODULE_ID} | Couldn't apply a player's damage`, error);
    answer(false);
  }
}

export function registerDamageRelay() {
  globalThis.Hooks?.on?.("dnd5e.preApplyDamage", (actor, amount, updates, options) => { noteBefore(actor, updates, options); });
  globalThis.Hooks?.on?.("dnd5e.applyDamage", actor => { noteAfter(actor).catch(error => console.warn(`${MODULE_ID} | Couldn't note the damage applied`, error)); });
  globalThis.game?.socket?.on?.(SOCKET, data => { hearDamageRequest(data); });
}
