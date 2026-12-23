/**
 * Companions' movement. Foundry records a token's movement only while the token has a combatant in a started combat,
 * and clears combatants' movement at the start of every turn and when they leave the combat. A companion has no
 * combatant (its seat is on its master's, companions.mjs), so its moves are recorded and cleared here the same way: the
 * HUD counts its movement and Foundry's ruler shows its path for the turn.
 */
import { MODULE_ID } from "./constants.mjs";
import { companionKind, companionSeat } from "./companions.mjs";

/** Whether a token's moves are recorded as a companion's: it has a seat in the started combat on its scene. */
export function recordsAsCompanion(token, combat = globalThis.game?.combat) {
  if (!combat?.started || !token?.actor) return false;
  const scene = combat.scene ?? null;
  if (scene && token.parent && scene.id !== token.parent.id) return false;
  return Boolean(companionSeat(token.actor, combat));
}

/** Record a companion's moves as Foundry records a combatant's. */
export function patchMovementHistory(TokenDocument = globalThis.CONFIG?.Token?.documentClass) {
  let proto = TokenDocument?.prototype;
  while (proto && !Object.prototype.hasOwnProperty.call(proto, "_shouldRecordMovementHistory")) proto = Object.getPrototypeOf(proto);
  if (!proto || proto._shouldRecordMovementHistory.archudCompanions) return false;
  const original = proto._shouldRecordMovementHistory;
  const wrapped = function (...args) {
    return Boolean(original.call(this, ...args)) || recordsAsCompanion(this);
  };
  wrapped.archudCompanions = true;
  proto._shouldRecordMovementHistory = wrapped;
  return true;
}

/**
 * Clear the recorded movement of the companions in a combat's scene: those with a seat when a turn starts, every
 * companion when the combat ends.
 */
export async function clearCompanionMovement(combat, { ended = false } = {}) {
  const scene = combat?.scene ?? globalThis.canvas?.scene ?? null;
  if (!scene?.tokens) return;
  const ids = Array.from(scene.tokens).filter(token => token._source?._movementHistory?.length && token.actor
    && (ended ? companionKind(token.actor) : companionSeat(token.actor, combat))).map(token => token.id);
  if (!ids.length) return;
  try {
    await scene.updateEmbeddedDocuments("Token", ids.map(_id => ({ _id })), { diff: false, noHook: true, _clearMovementHistory: true });
  } catch (error) {
    console.warn(`${MODULE_ID} | Couldn't clear the companions' movement history`, error);
  }
}
