/**
 * Undo for the HUD's turn. Each record stores the turn (action, bonus action, reaction, attacks still paid for) from before
 * an action or a movement. Undoing puts that back; for movement it reverts the token's recorded move; for an action it
 * also gives back what dnd5e spent on it (the spell slot, the use), takes off the conditions it set and the effects it
 * began, and takes back the damage its rolls did (through the GM for creatures the player doesn't own). Chat cards stay.
 * Deleting an action's chat card gives that action back: the newest entry is undone without its damage, an older one
 * returns what it spent while the entries after it stay.
 */
import { MODULE_ID, MOVEMENT_OVER, number, setting } from "./constants.mjs";
import { isLeadWindow } from "./windows.mjs";
import { list } from "./dnd5e.mjs";
import { damageRolledFor, undoDamage } from "./damage-relay.mjs";
import { canUpdateCombatant, combatantForActor, dashesFor, economySnapshot, freeBonusDash, getCombatEconomy, isActiveCombatant, movementDistanceForHistory, movementOver, turnMovementHistory, uncommandCompanion } from "./economy.mjs";

const MAX_HISTORY = 20;

export function getHudUndoHistory(actor, combat = globalThis.game?.combat) {
  const combatant = combatantForActor(actor, combat);
  const history = combatant?.flags?.[MODULE_ID]?.undoHistory;
  const user = globalThis.game?.user;
  return (Array.isArray(history) ? history : [])
    .filter(record => record?.actorId === actor?.id && (user?.isGM || !record.userId || record.userId === user?.id));
}

export function getHudUndoRecord(actor, combat = globalThis.game?.combat) {
  return getHudUndoHistory(actor, combat).at(-1) ?? null;
}

function allHistory(combatant) {
  const history = combatant?.flags?.[MODULE_ID]?.undoHistory;
  return Array.isArray(history) ? history : [];
}

export function actionUndoRecord(actor, action, economyBefore) {
  return {
    version: 1,
    type: "action",
    actionId: String(action?.id ?? ""),
    actionName: String(action?.name ?? "Action"),
    actorId: actor?.id ?? "",
    userId: globalThis.game?.user?.id ?? "",
    economy: economySnapshot(economyBefore),
    createdAt: Date.now()
  };
}

/** Flag changes that append a record to the combatant's undo history. */
export function appendUndoChanges(combatant, record) {
  const history = [...allHistory(combatant), record].slice(-MAX_HISTORY);
  return { [`flags.${MODULE_ID}.undoHistory`]: history };
}

/** Undone, Ready no longer holds its action, and a readied action that was let go is readied again. */
function heldChanges(combatant, record) {
  if (!record?.readied && !record?.fired) return {};
  const others = list(combatant.flags?.[MODULE_ID]?.held).filter(entry => entry.id !== (record.fired?.id ?? record.readied));
  return { [`flags.${MODULE_ID}.held`]: record.fired ? [...others, record.fired] : others };
}

/** Keep a condition an action put on its target with that action's newest entry, so undoing the action takes it off. */
export async function noteTargetStatus(actor, actionId, { status, token }, combat = globalThis.game?.combat) {
  const combatant = combatantForActor(actor, combat);
  const record = getHudUndoHistory(actor, combat).findLast(entry => entry.actionId === actionId);
  if (!record || !token || !canUpdateCombatant(combatant)) return false;
  const noted = { ...record, statuses: [...list(record.statuses), { status, active: false, token }] };
  await combatant.update({ [`flags.${MODULE_ID}.undoHistory`]: allHistory(combatant).map(entry => (entry === record ? noted : entry)) });
  return true;
}

const T = (key, fallback) => { const id = `ARCHUD.ActionHud.DnD.${key}`; const text = globalThis.game?.i18n?.localize?.(id); return text && text !== id ? text : fallback; };

/**
 * A completed token move on the creature's own turn. Moves add up; once they pass the Speed the creature takes the Dash
 * for it: as a bonus action when a feature lets it (Cunning Action), else with its action. With "Moving past your Speed"
 * set to Show, it only shows. Every move can be undone.
 */
export async function recordHudMovement(token, movement, user, combat = globalThis.game?.combat) {
  const actor = token?.actor;
  const combatant = combatantForActor(actor, combat);
  if (!actor || !combatant || !canUpdateCombatant(combatant) || user?.id !== globalThis.game?.user?.id) return false;
  // Being shoved or dragged on someone else's turn doesn't cost the creature its movement.
  if (!isActiveCombatant(combatant, combat)) return false;
  const movementId = movement?.id ?? token.movementHistory?.at?.(-1)?.movementId;
  if (!movementId || !token.movementHistory?.some?.(waypoint => waypoint.movementId === movementId)) return false;
  const latest = getHudUndoRecord(actor, combat);
  if (latest?.type === "movement" && latest.movementId === movementId) return false;
  const economy = getCombatEconomy(actor, combat);
  if (!economy) return false;
  const history = turnMovementHistory(token, economy.movementStart, economy.movementFrom);
  const first = history.findIndex(waypoint => waypoint.movementId === movementId);
  if (first < 0) return false;
  const own = history.slice(first).filter(waypoint => waypoint.movementId === movementId);
  const distance = movementDistanceForHistory(token, first > 0 ? [history[first - 1], ...own] : own);
  const used = number(movementDistanceForHistory(token, history)) + number(economy.stood);
  const before = economySnapshot(economy, combat);
  const next = { ...before };
  const spent = { type: "free", count: 0 };
  const names = [];
  if (setting("trackMovement", true) && movementOver() === MOVEMENT_OVER.DASH) {
    for (let need = dashesFor(used, economy.speed) - number(before.dash); need > 0; need--) {
      const bonus = next.bonus > 0 ? freeBonusDash(actor) : null;
      const haste = next.credits.find(credit => credit.id === "haste" && credit.left > 0);
      if (bonus) { next.bonus -= 1; spent.type = "bonus"; names.push(bonus.name); }
      else if (next.actions > 0) { next.actions -= 1; spent.type = "action"; names.push(""); }
      else if (haste) { next.credits = next.credits.filter(credit => credit !== haste); names.push(haste.name); }
      else break;
      next.dash += 1;
      spent.count += 1;
    }
  }
  const record = {
    version: 1,
    type: "movement",
    actionName: spent.count ? T("Dash", "Dash") : T("Move", "Move"),
    item: names.filter(Boolean).join(", "),
    actorId: actor.id,
    userId: user.id,
    tokenUuid: token.uuid ?? "",
    movementId,
    feet: Math.round(distance * 10) / 10,
    spent: spent.count ? spent : { type: "free", count: 0 },
    economy: before,
    createdAt: Date.now()
  };
  await combatant.update({ [`flags.${MODULE_ID}.economy`]: next, ...appendUndoChanges(combatant, record) });
  return true;
}

/** The damage and healing an undone action's rolls did: everything linked to the card it was used from. */
async function undoRecordDamage(actor, record) {
  const damage = damageRolledFor(actor, { usageId: record.usageId, messageId: record.messageId });
  if (!damage.length) return [];
  try {
    return await undoDamage(damage.map(message => message.id));
  } catch (error) {
    console.error(`${MODULE_ID} | Couldn't take back the undone action's damage`, error);
    return [];
  }
}

/**
 * What an action spent and changed besides the turn: dnd5e keeps what it used (a spell slot, a use, ammunition) on the
 * card, and gives it back itself. The conditions and effects it set go, and the area it placed.
 */
export async function giveBackUse(actor, record, { message = null } = {}) {
  const card = message ?? (record?.usageId ? globalThis.game?.messages?.get?.(record.usageId) : null);
  const deltas = card?.system?.deltas ?? null;
  const fail = what => error => console.warn(`${MODULE_ID} | Couldn't give back ${what} of ${record?.actionName ?? "an action"}`, error);
  if (deltas && actor?.isOwner) {
    const activity = card.getAssociatedActivity?.() ?? (record.activity ? globalThis.fromUuidSync?.(record.activity, { strict: false }) : null);
    if (typeof activity?.refund === "function") {
      await activity.refund(deltas).then(() => (message ? null : card.update?.({ "system.deltas": null }))).catch(fail("the resources"));
    }
  }
  if (!message && card?.flags?.[MODULE_ID]?.save) await card.unsetFlag(MODULE_ID, "save").catch(fail("the save asked for"));
  const shot = record?.ammunition ? actor?.items?.get?.(record.ammunition.id) : null;
  if (shot && actor.isOwner) await shot.update({ "system.quantity": number(shot.system?.quantity) + number(record.ammunition.count) }).catch(fail("the ammunition"));
  for (const uuid of list(record?.effects)) await globalThis.fromUuidSync?.(uuid, { strict: false })?.delete?.()?.catch?.(fail("the effects"));
  for (const entry of list(record?.statuses)) await (entry.token ? globalThis.fromUuidSync?.(entry.token, { strict: false })?.actor : actor)?.toggleStatusEffect?.(entry.status, { active: entry.active })?.catch?.(fail("the conditions"));
  for (const id of list(record?.regions)) await globalThis.canvas?.scene?.regions?.get?.(id)?.delete?.()?.catch?.(fail("the area"));
}

async function resolveToken(uuid, fallback) {
  if (!uuid) return fallback ?? null;
  const resolved = globalThis.fromUuidSync?.(uuid) ?? await globalThis.fromUuid?.(uuid);
  return resolved ?? fallback ?? null;
}

export async function undoLastHudAction(actor, combat = globalThis.game?.combat) {
  const combatant = combatantForActor(actor, combat);
  const visible = getHudUndoHistory(actor, combat);
  const record = visible.at(-1) ?? null;
  if (!combatant || !record || !canUpdateCombatant(combatant)) return { success: false, reason: "There is nothing to undo this turn." };
  const remaining = allHistory(combatant).filter(entry => entry !== record);
  try {
    if (record.type === "movement") {
      const token = await resolveToken(record.tokenUuid, combatant.token);
      if (!token?.revertRecordedMovement || !await token.revertRecordedMovement(record.movementId)) {
        return { success: false, reason: "That movement can no longer be undone." };
      }
    }
    const changes = { [`flags.${MODULE_ID}.undoHistory`]: remaining, ...heldChanges(combatant, record) };
    if (record.economy) changes[`flags.${MODULE_ID}.economy`] = { ...record.economy };
    await combatant.update(changes);
    const reverted = record.type === "action" ? await undoRecordDamage(actor, record) : [];
    if (record.type === "action") await giveBackUse(actor, record);
    await takeBackCommand(record);
    return { success: true, actionName: record.actionName, type: record.type, remaining: remaining.length, reverted };
  } catch (error) {
    console.error(`${MODULE_ID} | Could not undo the last HUD action`, error);
    return { success: false, reason: "The last action could not be undone.", error };
  }
}

const count = value => Math.max(0, Math.floor(Number(value) || 0));

/** A Command given back takes the minion's commanded actions with it. */
async function takeBackCommand(record) {
  if (!record?.command) return;
  const companion = globalThis.fromUuidSync?.(record.command) ?? null;
  try {
    if (companion) await uncommandCompanion(companion);
  } catch (error) {
    console.warn(`${MODULE_ID} | Couldn't take back the command`, error);
  }
}

/** Whether this window gives back an action whose card was deleted: the active GM's leading window, else the action's user's. */
export function restoresHere(record, combatant, { game = globalThis.game, lead = isLeadWindow } = {}) {
  const gm = game?.users?.activeGM ?? null;
  if (gm) return gm.id === game.user?.id && lead();
  return Boolean(record?.userId && record.userId === game?.user?.id && canUpdateCombatant(combatant)) && lead();
}

/** The combatant and history entry a chat card belongs to. */
function entryForMessage(messageId, combats) {
  for (const combat of combats ?? []) {
    for (const combatant of combat?.combatants ?? []) {
      const record = allHistory(combatant).find(entry => entry?.type === "action" && [entry.messageId, entry.usageId].includes(messageId));
      if (record) return { combatant, record };
    }
  }
  return null;
}

/**
 * Give back the action whose chat card was deleted. The newest entry goes back to the economy from before it; an older
 * one returns what it spent (the action, bonus action or reaction), and the entries after it are moved by the same
 * amount so undoing them later stays right. Damage the action did is left as it is. Clearing the whole log changes nothing.
 */
export async function restoreDeletedAction(message, options = {}, { combats = globalThis.game?.combats ?? [], game = globalThis.game, lead = isLeadWindow } = {}) {
  if (!message?.id || options?.deleteAll) return null;
  const found = entryForMessage(message.id, combats);
  if (!found || !restoresHere(found.record, found.combatant, { game, lead })) return null;
  const back = await giveBack(found.combatant, found.record);
  await giveBackUse(found.combatant.actor, found.record, { message: found.record.usageId === message.id ? message : null });
  return back;
}

/** Give back what one history entry spent; see restoreDeletedAction. */
async function giveBack(combatant, record) {
  const history = allHistory(combatant);
  const index = history.indexOf(record);
  const current = combatant.flags?.[MODULE_ID]?.economy ?? null;
  let economy;
  let remaining;
  if (index === history.length - 1) {
    economy = record.economy ? { ...record.economy } : current;
    remaining = history.slice(0, index);
  } else {
    const type = String(record.spent?.type ?? "");
    const pool = { action: ["actions", "maxActions"], bonus: ["bonus", "maxBonus"], reaction: ["reactions", "maxReactions"] }[type];
    const spent = count(record.spent?.count);
    const shift = state => {
      if (!state) return state;
      const next = { ...state };
      if (pool && spent) next[pool[0]] = Math.min(count(state[pool[1]]) || Infinity, count(state[pool[0]]) + spent);
      if (record.attack) next.attacks = Math.max(0, count(state.attacks) - 1);
      return next;
    };
    economy = shift(current);
    remaining = history.filter(entry => entry !== record).map((entry, at) => (at >= index ? { ...entry, economy: shift(entry.economy) } : entry));
  }
  const changes = { [`flags.${MODULE_ID}.undoHistory`]: remaining, ...heldChanges(combatant, record) };
  if (economy) changes[`flags.${MODULE_ID}.economy`] = economy;
  await combatant.update(changes);
  await takeBackCommand(record);
  return { actionName: record.actionName, actorId: record.actorId, newest: index === history.length - 1 };
}

export function registerDeletedActions() {
  Hooks.on("deleteChatMessage", (message, options) => {
    restoreDeletedAction(message, options).catch(error => console.error(`${MODULE_ID} | Couldn't give back the action of a deleted chat card`, error));
  });
}

/** Rewind newest-first through the selected entry. */
export async function undoHudActionsThrough(actor, historyIndex, combat = globalThis.game?.combat) {
  const history = getHudUndoHistory(actor, combat);
  const targetIndex = Math.floor(Number(historyIndex));
  if (!Number.isInteger(targetIndex) || targetIndex < 0 || targetIndex >= history.length) {
    return { success: false, reason: "That history entry is no longer available." };
  }
  const selected = history[targetIndex];
  const undone = [];
  const reverted = new Set();
  for (let index = history.length - 1; index >= targetIndex; index -= 1) {
    const result = await undoLastHudAction(actor, combat);
    if (!result.success) {
      return { ...result, partial: undone.length > 0, undone, reverted: [...reverted], reason: undone.length ? `${result.reason} ${undone.length} newer entries were already undone.` : result.reason };
    }
    undone.push(result.actionName);
    for (const name of result.reverted ?? []) reverted.add(name);
  }
  return { success: true, actionName: selected.actionName, count: undone.length, undone, reverted: [...reverted], remaining: targetIndex };
}
