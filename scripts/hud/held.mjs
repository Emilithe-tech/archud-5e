/**
 * Ready: the action now, the readied thing with the reaction when its trigger happens. Anything still readied at the
 * start of the creature's next turn is lost (the economy reset clears it).
 */
import { MODULE_ID } from "./constants.mjs";
import { canUpdateCombatant, combatantForActor, economyAfter, ensureCombatEconomy } from "./economy.mjs";
import { executeHudAction } from "./execution.mjs";
import { actionUndoRecord, appendUndoChanges } from "./undo.mjs";

export const HOLD_COST = 1;
export const HOLD_TRIGGERS = Object.freeze(["enemyNear", "targetMoves", "allyCalls", "foeAttacks"]);
const FLAG = "held";

/** What takes an action can be readied. */
export function canReady(action) {
  return (action?.cost?.type ?? "action") === "action" && !action?.multiattack;
}

export function getHeldActions(actor, combat = globalThis.game?.combat) {
  const held = combatantForActor(actor, combat)?.flags?.[MODULE_ID]?.[FLAG];
  return Array.isArray(held) ? held : [];
}

export async function holdHudAction(actor, action, { selections = {}, trigger = HOLD_TRIGGERS[0], combat = globalThis.game?.combat } = {}) {
  if (!canReady(action)) return false;
  const economy = await ensureCombatEconomy(actor, combat);
  const combatant = economy?.combatant ?? combatantForActor(actor, combat);
  if (!combatant || !canUpdateCombatant(combatant) || !action?.id) return false;
  const next = economy ? economyAfter(economy, { type: "action", actions: HOLD_COST }) : null;
  if (economy && !next) return false;
  const entry = {
    id: globalThis.foundry?.utils?.randomID?.(16) ?? `held-${Date.now()}`,
    actionId: action.id, name: String(action.name ?? ""), img: String(action.img ?? ""),
    selections: { ...(selections ?? {}) }, trigger: HOLD_TRIGGERS.includes(trigger) ? trigger : HOLD_TRIGGERS[0], actions: HOLD_COST
  };
  const changes = { [`flags.${MODULE_ID}.${FLAG}`]: [...getHeldActions(actor, combat), entry] };
  if (next) {
    const name = globalThis.game?.i18n?.localize?.("ARCHUD.ActionHud.DnD.Ready") ?? "Ready";
    const record = { ...actionUndoRecord(actor, { id: "", name }, economy), item: entry.name, img: entry.img, spent: { type: "action", count: HOLD_COST }, readied: entry.id };
    Object.assign(changes, { [`flags.${MODULE_ID}.economy`]: next, ...appendUndoChanges(combatant, record) });
  }
  await combatant.update(changes);
  return entry;
}

/** Fire a readied action now: it costs the creature's reaction. */
export async function fireHeldAction(actor, heldId, { targetToken = null, event = null, placed = false, combat = globalThis.game?.combat } = {}) {
  const entry = getHeldActions(actor, combat).find(held => held.id === heldId);
  if (!entry) return { success: false, reason: "That readied action is gone." };
  const result = await executeHudAction(actor, entry.actionId, { selections: entry.selections, targetToken, event, placed, fired: entry, costOverride: { type: "reaction", actions: 1 } });
  if (result.success) await dropHeldAction(actor, heldId, combat);
  return result;
}

export async function dropHeldAction(actor, heldId, combat = globalThis.game?.combat) {
  const combatant = combatantForActor(actor, combat);
  if (!combatant || !canUpdateCombatant(combatant)) return false;
  await combatant.update({ [`flags.${MODULE_ID}.${FLAG}`]: getHeldActions(actor, combat).filter(held => held.id !== heldId) });
  return true;
}
