/**
 * Companions in an encounter: a beast master's beast, a steel defender, a familiar, whatever a spell summoned. When one
 * has no initiative of its own it acts in its master's turn, so the HUD gives it a seat on its master's combatant: an
 * object that stands in for a combatant and keeps the companion's own action, bonus action, reaction, movement and
 * history in the master's flags (companions.<key>).
 *
 * Some only take the Dodge action until their master uses a bonus action to command them (Primal Companion, Steel
 * Defender): what made them says so in its text.
 */
import { plainText } from "./features.mjs";
import { MODULE_ID } from "./constants.mjs";

const list = value => (value && typeof value[Symbol.iterator] === "function" ? [...value] : value?.contents ?? []);

/** What made the creature: the summoning feature or spell dnd5e keeps on it, and its caster. */
export function summonedBy(actor) {
  const summon = actor?.flags?.dnd5e?.summon ?? null;
  if (!summon?.origin) return null;
  try {
    const item = globalThis.fromUuidSync?.(summon.origin, { strict: false }) ?? null;
    return { item, actor: item?.actor ?? item?.parent ?? null, level: Number(summon.level) || 0 };
  } catch { return null; }
}

/** Whether a creature is somebody's companion: summoned, or an NPC a player owns. */
export function companionKind(actor) {
  if (!actor || actor.type !== "npc") return null;
  if (actor.flags?.dnd5e?.summon?.origin) return "minion";
  return actor.hasPlayerOwner ? "minion" : null;
}

const COMMAND = /unless you (?:take|use|spend) (?:a|your|an) (bonus action|action)[^.]{0,60}command|(?:take|use) (?:a|an|your) (bonus action|action)[^.]{0,50}(?:to )?(?:mentally |verbally )?command/i;
const BONUS_NAMES = /\b(beast of the (land|sea|sky)|primal companion|steel defender|homunculus servant|iron defender|drake companion|reanimated companion|wildfire spirit|eldritch cannon)\b/i;

/** What commanding a companion costs its master: "bonus", "action", or "" when it acts by itself on their turn. */
export function commandNeeded(actor) {
  const own = actor?.flags?.[MODULE_ID]?.command;
  if (["bonus", "action", "none"].includes(own)) return own === "none" ? "" : own;
  const text = plainText(summonedBy(actor)?.item?.system?.description?.value);
  const said = text.match(COMMAND);
  if (said) return /bonus/i.test(said[1] ?? said[2]) ? "bonus" : "action";
  return BONUS_NAMES.test(String(actor?.name ?? "")) || BONUS_NAMES.test(String(actor?.prototypeToken?.name ?? "")) ? "bonus" : "";
}

/** Where a companion's seat keeps its data: its own actor, or its token when the token isn't linked (summons). */
export function seatKey(actor) {
  const token = actor?.isToken ? actor.token : null;
  return token?.id ? `token-${token.id}` : String(actor?.id ?? "");
}

/**
 * The combatant that is this creature. Unlinked tokens of one creature share its actor id, so a token's actor is
 * found by its token; the actor id alone only finds a creature that isn't a token's own copy.
 */
export function realCombatant(actor, combat) {
  if (!actor || !combat) return null;
  // in the encounter twice (a Thief's two turns in the first round): the turn being taken
  const current = combat.combatant ?? null;
  if (current && (current.actor === actor || (actor.uuid && current.actor?.uuid === actor.uuid))) return current;
  const combatants = Array.from(combat.combatants ?? []);
  const exact = combatants.find(combatant => combatant.actor === actor || (actor.uuid && combatant.actor?.uuid === actor.uuid));
  if (exact) return exact;
  const token = actor.isToken ? actor.token : null;
  if (token?.id) return combatants.find(combatant => (combatant.tokenId ?? combatant.token?.id) === token.id) ?? null;
  return combatants.find(combatant => combatant.actor?.id === actor.id && !combatant.actor?.isToken)
    ?? combatants.find(combatant => combatant.actor?.id === actor.id) ?? null;
}

/** The creature a companion acts for: whoever summoned it, else the character in the encounter its player owns. */
export function companionMaster(actor, { combat = globalThis.game?.combat, users = globalThis.game?.users } = {}) {
  if (!companionKind(actor) || !combat) return null;
  const summoner = summonedBy(actor)?.actor ?? null;
  if (summoner) return realCombatant(summoner, combat) ? summoner : null;
  const owners = list(users).filter(user => !user.isGM && actor.testUserPermission?.(user, "OWNER"));
  if (!owners.length) return null;
  const characters = list(combat.combatants).map(combatant => combatant.actor)
    .filter(candidate => candidate && candidate.id !== actor.id && candidate.type === "character" && owners.some(user => candidate.testUserPermission?.(user, "OWNER")));
  const assigned = characters.find(candidate => owners.some(user => user.character?.id === candidate.id));
  return assigned ?? (characters.length === 1 ? characters[0] : null);
}

/** A companion's place in the encounter, on its master's combatant. */
export class CompanionSeat {
  constructor(actor, master, kind) {
    this.actor = actor;
    this.master = master;
    this.kind = kind;
    this.key = seatKey(actor);
    this.isSeat = true;
  }

  get id() { return this.master.id; }
  get combat() { return this.master.combat; }
  get initiative() { return this.master.initiative; }
  get isOwner() { return Boolean(this.master.isOwner); }
  testUserPermission(user, level) { return Boolean(this.master.testUserPermission?.(user, level)); }

  /** The companion's token document. */
  get token() {
    return this.actor.token ?? this.actor.getActiveTokens?.(false, true)?.[0] ?? null;
  }

  historyLength() {
    return Array.from(this.token?.movementHistory ?? []).length;
  }

  get #root() { return this.master.flags?.[MODULE_ID] ?? {}; }

  /** The seat's own data on the master's combatant. */
  get own() { return this.#root.companions?.[this.key] ?? {}; }

  get flags() { return { [MODULE_ID]: this.own }; }

  getFlag(scope, key) {
    return scope === MODULE_ID ? this.flags[MODULE_ID]?.[key] : this.master.getFlag?.(scope, key);
  }

  async setFlag(scope, key, value) {
    return this.update({ [`flags.${scope}.${key}`]: value });
  }

  async unsetFlag(scope, key) {
    return this.update({ [`flags.${scope}.-=${key}`]: null });
  }

  /** Writes to this module's flags go to the master's combatant, into the seat's own data. */
  async update(changes = {}) {
    const prefix = `flags.${MODULE_ID}.`;
    const out = {};
    for (const [path, value] of Object.entries(changes)) {
      if (!path.startsWith(prefix)) continue;
      out[`${prefix}companions.${this.key}.${path.slice(prefix.length)}`] = value;
    }
    if (Object.keys(out).length) await this.master.update(out);
    return this;
  }

  /** Forget the movement of earlier turns, as Foundry does for combatants' tokens when a turn starts. */
  async clearMovement() {
    const token = this.token;
    if (!token?._source?._movementHistory?.length || !token.canUserModify?.(globalThis.game?.user, "update")) return;
    try {
      await token.clearMovementHistory?.();
    } catch (error) {
      console.warn(`${MODULE_ID} | Couldn't clear ${this.actor?.name}'s movement history`, error);
    }
  }

  /** A new turn for the seat. */
  async reset(key, economy) {
    await this.clearMovement();
    const movementStart = this.historyLength();
    const path = `flags.${MODULE_ID}.companions.${this.key}`;
    return this.master.update({ [path]: { economy: { ...economy, key, movementStart }, undoHistory: [], held: [] } });
  }
}

/** The seat for a companion whose master is in the encounter. */
export function companionSeat(actor, combat = globalThis.game?.combat) {
  const kind = companionKind(actor);
  if (!kind || !combat) return null;
  const master = realCombatant(companionMaster(actor, { combat }), combat);
  return master ? new CompanionSeat(actor, master, kind) : null;
}

/** A master's companions with a token on the scene. */
export function companionsOf(master, { tokens = globalThis.canvas?.tokens?.placeables ?? [], combat = globalThis.game?.combat } = {}) {
  if (!master) return [];
  const seen = new Set();
  const out = [];
  for (const token of tokens) {
    const actor = token?.actor;
    if (!actor || seen.has(seatKey(actor)) || !companionKind(actor)) continue;
    const owner = companionMaster(actor, { combat });
    if (owner && (owner.id === master.id || (owner.uuid && owner.uuid === master.uuid))) {
      seen.add(seatKey(actor));
      out.push(actor);
    }
  }
  return out;
}
