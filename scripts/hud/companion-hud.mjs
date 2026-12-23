/**
 * Companions on the HUD. On the master's HUD: a button in the rail for each companion on the scene (its face; a click
 * opens its HUD) and, for each one that waits for a command (a Primal Companion, a Steel Defender), a Command card that
 * takes the master's bonus action and gives it its action. On a companion's HUD: its master's face in the rail to go
 * back, and Command or Back to the master where End Turn is.
 */
import { commandNeeded, companionsOf, seatKey, summonedBy } from "./companions.mjs";
import { combatantForActor, getCombatEconomy } from "./economy.mjs";

const L = (key, fallback = key) => {
  const text = globalThis.game?.i18n?.localize?.(key);
  return text && text !== key ? text : fallback;
};
const F = (key, data, fallback) => {
  const text = globalThis.game?.i18n?.format?.(key, data);
  if (text && text !== key) return text;
  return String(fallback ?? key).replace(/\{(\w+)\}/g, (_, name) => String(data?.[name] ?? ""));
};
const K = name => `ARCHUD.ActionHud.Companion.${name}`;

const DEFAULT_ART = /^(icons\/svg\/|systems\/dnd5e\/icons\/svg\/)/;

/** The creature's token on this scene, as a placeable. */
export function tokenOf(actor) {
  if (!actor) return null;
  return actor.token?.object ?? actor.getActiveTokens?.(false, false)?.[0] ?? null;
}

/** A face for the rail: the creature's portrait, else its token's art. */
export function faceOf(actor) {
  const img = String(actor?.img ?? "");
  if (img && !DEFAULT_ART.test(img)) return img;
  return String(tokenOf(actor)?.document?.texture?.src ?? actor?.prototypeToken?.texture?.src ?? img);
}

const canControl = actor => Boolean(globalThis.game?.user?.isGM || actor?.isOwner);

/** An actor's companions: with a place in the encounter on its turn, or out of one whatever it summoned here. */
export function companionsFor(actor, { combat = globalThis.game?.combat, tokens = globalThis.canvas?.tokens?.placeables ?? [] } = {}) {
  if (!actor) return [];
  const own = combat && combatantForActor(actor, combat) ? companionsOf(actor, { combat, tokens }) : [];
  if (own.length) return own.filter(canControl);
  const seen = new Set();
  return Array.from(tokens ?? []).map(token => token?.actor).filter(other => {
    if (!other || other === actor || seen.has(other.uuid) || summonedBy(other)?.actor?.id !== actor.id || !canControl(other)) return false;
    seen.add(other.uuid);
    return true;
  });
}

/** The Command card for each of a master's companions that waits for one. Greyed once it has been commanded. */
export function commandActions(master, { combat = globalThis.game?.combat, tokens } = {}) {
  if (!master || !combat || combatantForActor(master, combat)?.isSeat) return [];
  return companionsOf(master, { combat, ...(tokens ? { tokens } : {}) })
    .filter(companion => commandNeeded(companion) && canControl(companion))
    .map(companion => {
      const economy = getCombatEconomy(companion, combat);
      const commanded = Boolean(economy?.commanded);
      return {
        id: `command:${seatKey(companion)}`, kind: "command", name: F(K("Command"), { name: companion.name }, "Command {name}"),
        img: faceOf(companion), cost: { type: commandNeeded(companion), actions: 1 }, companionUuid: companion.uuid, companion,
        tags: [companion.name], category: companion.name, summary: "", traits: [], effects: {},
        // first among Favorites while it's still to do this turn
        lead: !commanded && Boolean(economy?.active),
        disabled: commanded, disabledReason: commanded ? F(K("Already"), { name: companion.name }, "{name} is already commanded this turn.") : ""
      };
    });
}

/** One rail button: whose face, the actions they have left, and whether a command is still to give. */
function mate(actor, { combat, back = false } = {}) {
  const economy = getCombatEconomy(actor, combat);
  const token = tokenOf(actor);
  const seat = economy?.combatant;
  const minion = Boolean(seat?.isSeat && commandNeeded(actor));
  const due = minion && !economy.commanded && Boolean(economy.active) && !economy.actions;
  const state = !minion ? "" : economy.commanded ? L(K("Commanded"), "Commanded") : L(K("NotCommanded"), "Not commanded");
  return {
    uuid: String(actor.uuid ?? ""), tokenId: String(token?.id ?? ""), name: String(actor.name ?? ""), img: faceOf(actor),
    actions: economy ? Math.max(0, Number(economy.actions) || 0) : 0, due, back,
    tip: back ? F(K("Back"), { name: actor.name }, "Back to {name}") : state ? `${actor.name} · ${state}` : String(actor.name ?? "")
  };
}

/**
 * The rail's switches: on a master's HUD its companions on the scene; on a companion's HUD its master. Only creatures
 * this user can take control of, with a token here.
 */
export function creatureSwitches(actor, { combat = globalThis.game?.combat, tokens } = {}) {
  if (!actor || !combat) return [];
  const seat = combatantForActor(actor, combat);
  if (seat?.isSeat) {
    const master = seat.master?.actor;
    return master && canControl(master) && tokenOf(master) ? [mate(master, { combat, back: true })] : [];
  }
  if (!seat) return [];
  return companionsOf(actor, { combat, ...(tokens ? { tokens } : {}) })
    .filter(companion => canControl(companion) && tokenOf(companion))
    .map(companion => mate(companion, { combat }));
}

/**
 * What a companion's HUD shows where End Turn would be: Command (the master's bonus action, or its action) for one that waits for it and hasn't been
 * commanded this turn, else Back to the master.
 */
export function companionTurn(actor, { combat = globalThis.game?.combat } = {}) {
  const seat = combatantForActor(actor, combat);
  if (!seat?.isSeat) return null;
  const master = seat.master?.actor ?? null;
  const economy = getCombatEconomy(actor, combat);
  const mine = canControl(master);
  const needs = commandNeeded(actor);
  const command = Boolean(needs) && mine && Boolean(economy?.active) && !economy?.commanded;
  return {
    kind: seat.kind, master: String(master?.name ?? ""), masterTokenId: String(tokenOf(master)?.id ?? ""),
    whose: F(K("Turn"), { name: master?.name ?? "" }, "{name}'s turn"),
    command, commandCost: needs === "action" ? { actions: true } : { bonus: true }, back: mine && !command && Boolean(tokenOf(master)),
    backLabel: F(K("Back"), { name: master?.name ?? "" }, "Back to {name}")
  };
}

/** Take control of a creature's token, so the HUD follows it. */
export function switchTo(tokenId) {
  const token = globalThis.canvas?.tokens?.get?.(tokenId);
  if (!token?.control) return false;
  token.control({ releaseOthers: true });
  return true;
}

/** The chat line a command posts. */
export function commandLine(master, companion) {
  return F(K("Line"), { master: master?.name ?? "", name: companion?.name ?? "" }, "{master} commands {name}.");
}

