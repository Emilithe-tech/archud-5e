/** The Action HUD's parts: the hero column, the middle (party strip, cards or a composer), the target, and the rail. */
export const HUD_PARTS = Object.freeze(["hero", "main", "target", "rail"]);

/** Part names other code still asks for, mapped to the parts that now show that information. */
const LEGACY_PARTS = Object.freeze({ self: ["hero"], workspace: ["main"], economy: ["rail", "main"], party: ["hero", "main"], target: ["target", "main"] });

/** Parts to render for a refresh request; null means everything. */
export function mapHudParts(parts) {
  if (!Array.isArray(parts)) return null;
  return [...new Set(parts.flatMap(part => HUD_PARTS.includes(part) ? [part] : LEGACY_PARTS[part] ?? []))];
}

/**
 * Which parts to refresh when an actor changes.
 * @param {object} options
 * @param {string} options.actorId - the actor that changed
 * @param {string} [options.hudActorId] - the hero the HUD follows
 * @param {string[]} [options.targetActorIds] - actors the user targets
 * @param {string[]} [options.partyActorIds] - heroes that can appear in the party strip
 * @returns {string[]}
 */
export function hudRefreshPartsForActor({ actorId, hudActorId, targetActorIds = [], partyActorIds = [] } = {}) {
  if (!actorId) return [];
  if (actorId === hudActorId) return ["hero", "main", "rail"];
  const parts = new Set();
  if (targetActorIds.includes(actorId)) { parts.add("target"); parts.add("main"); }
  if (partyActorIds.includes(actorId)) { parts.add("hero"); parts.add("main"); }
  return [...parts];
}
