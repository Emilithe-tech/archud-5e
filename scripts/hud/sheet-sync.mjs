/**
 * Things used outside the HUD (the character sheet, chat cards, macros) count on the turn too, so the HUD stays right.
 * dnd5e says when an activity has been used and when an attack has been rolled, in the window that did it; the HUD's own
 * actions are counted when it runs them, so what happens while the HUD is acting is skipped.
 */
import { MODULE_ID, setting } from "./constants.mjs";
import { discoverHudActions } from "./discovery.mjs";
import { kindOf } from "./dnd5e.mjs";
import { combatantForActor, getCombatEconomy, isActiveCombatant, settle } from "./economy.mjs";
import { actionUndoRecord, appendUndoChanges } from "./undo.mjs";
import { chosenEffects, degreeOf, seesResult } from "./execution.mjs";

let acting = 0;

/** Whether the HUD is running an action now (and for a moment after). */
export const hudActing = () => acting > 0;

/** Run something the HUD counts itself; what dnd5e reports meanwhile isn't counted again. */
export async function asHud(work) {
  acting += 1;
  try { return await work(); } finally { setTimeout(() => { acting = Math.max(0, acting - 1); }, 400); }
}

/** The HUD action an activity stands for; null for one the HUD doesn't list (a crafting order, a passive). */
export function hudActionFor(actor, activity, actions = null) {
  const itemId = activity?.item?.id, activityId = activity?.id;
  if (!itemId) return null;
  const all = actions ?? discoverHudActions(actor, { includeMacros: false });
  return all.find(action => action.itemId === itemId && action.activityId === activityId)
    ?? all.find(action => action.itemId === itemId && action.choices?.some?.(choice => choice.id === activityId)) ?? null;
}

const lock = new Map();
/** One count at a time for a combatant, so two quick rolls don't both start from the same turn. */
async function inTurn(id, work) {
  const before = lock.get(id) ?? Promise.resolve();
  const next = before.catch(() => {}).then(work);
  lock.set(id, next);
  try { return await next; } finally { if (lock.get(id) === next) lock.delete(id); }
}

/** Count something used outside the HUD against its creature's turn, with an entry in This turn. */
export async function countOutside(activity, { slot = null, roll = null, message = null, usageId = "" } = {}) {
  const actor = activity?.actor ?? null;
  const combat = globalThis.game?.combat;
  const combatant = actor ? combatantForActor(actor, combat) : null;
  if (!combatant || !combat?.started || !setting("countOutsideRolls", true)) return null;
  return inTurn(combatant.id, async () => {
    const action = hudActionFor(actor, activity);
    if (!action || ["legendary", "lair", "long", "passive"].includes(action.cost.type)) return null;
    const own = isActiveCombatant(combatant, combat);
    // Actions and bonus actions only count on the creature's own turn; an attack off it is a reaction.
    if (!own && !action.attack && action.cost.type !== "reaction") return null;
    const economy = getCombatEconomy(actor, combat);
    if (!economy) return null;
    const level = slot ? Number(actor.system?.spells?.[slot]?.level) || 0 : 0;
    const settled = settle(economy, { actor, action, selections: { activity: activity.id, slotLevel: level, level: level || action.rank || 0 }, cost: action.choices?.find?.(choice => choice.id === activity.id)?.cost ?? action.cost, effects: chosenEffects(action), enforce: false });
    if (!settled) return null;
    const attack = action.kind === "strike";
    const record = {
      ...actionUndoRecord(actor, { id: action.id, name: attack ? (globalThis.game?.i18n?.localize?.("ARCHUD.ActionHud.DnD.Attack") ?? "Attack") : action.name }, economy),
      item: attack ? action.name : "", img: action.img ?? "", partOf: settled.partOf, attack,
      spent: { type: settled.cost.type, count: ["action", "bonus", "reaction"].includes(settled.cost.type) ? 1 : 0 },
      result: roll ? { degree: seesResult() ? degreeOf(roll) : null, total: Number(roll.total) || 0 } : null,
      messageId: message?.id ?? "", usageId, activity: activity.uuid ?? "", origin: activity.item?.uuid ?? ""
    };
    try {
      await combatant.update({ [`flags.${MODULE_ID}.economy`]: settled.next, ...appendUndoChanges(combatant, record) });
    } catch (error) {
      console.warn(`${MODULE_ID} | Couldn't count ${action.name} from outside the HUD`, error);
    }
    return settled;
  });
}

/** Cards whose use is counted and whose first attack roll is still to come: that roll is the same attack. */
const awaiting = new Set();
const rolled = new Set();

export function registerSheetSync() {
  Hooks.on("dnd5e.postUseActivity", (activity, usage, results) => {
    if (acting > 0) return;
    const id = results?.message?.id ?? "";
    if (kindOf(activity) === "attack" && id) awaiting.add(id);
    void countOutside(activity, { slot: usage?.spell?.slot ?? null, message: results?.message ?? null, usageId: id });
  });
  Hooks.on("dnd5e.postRollAttack", (rolls, { subject } = {}) => {
    if (acting > 0 || !subject) return;
    const roll = rolls?.[0] ?? null;
    const origin = String(roll?.options?.originatingMessage ?? "");
    if (awaiting.has(origin)) { awaiting.delete(origin); rolled.add(origin); return; }
    // a spell's next ray is part of casting it; a weapon's next roll from the same card is another attack
    if (subject.item?.type !== "weapon") return;
    void countOutside(subject, { roll, message: roll?.parent ?? null, usageId: rolled.has(origin) ? "" : origin });
  });
}
