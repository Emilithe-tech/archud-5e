/**
 * Initiative in the HUD's target column: before the encounter starts (or when joining late) the creature rolls it, with
 * advantage or disadvantage when something gives it; afterwards the card shows the roll and its place in the order.
 */
import { combatantForActor } from "./economy.mjs";
import { initiativeModifier } from "./dnd5e.mjs";

const signed = value => (Number(value) >= 0 ? `+${Number(value)}` : `−${Math.abs(Number(value))}`);
const KINDS = Object.freeze(["normal", "advantage", "disadvantage"]);

/** How this creature rolls it by itself: dnd5e knows about advantage from features and conditions (Alert, Surprised). */
export function initiativeMode(actor) {
  try {
    const roll = actor?.getInitiativeRollConfig?.({})?.options ?? {};
    return roll.advantage && !roll.disadvantage ? "advantage" : roll.disadvantage && !roll.advantage ? "disadvantage" : "normal";
  } catch { return "normal"; }
}

/** A situational bonus or penalty as typed ("+1d4", "-2", "1d6 + 1"): its formula, "" for none, null when it can't be rolled. */
export function bonusFormula(text) {
  const formula = String(text ?? "").trim().replace(/[−–]/g, "-").replace(/^\+\s*/, "");
  if (!formula) return "";
  try { return formula.length <= 60 && /\d|@/.test(formula) && globalThis.Roll?.validate?.(formula) !== false ? formula : null; } catch { return null; }
}

const joined = (base, bonus) => (bonus ? `${base} ${bonus.startsWith("-") ? `- ${bonus.slice(1).trim()}` : `+ ${bonus}`}` : base);

/** What the card says it rolls: "1d20 +3", with the bonus typed for it. "" while that bonus can't be read. */
export function initiativeFormula(actor, state = {}) {
  const bonus = bonusFormula(state.initiativeBonus);
  if (bonus === null) return "";
  const kind = state.initiativeKind || initiativeMode(actor);
  const mod = initiativeModifier(actor);
  const dice = { advantage: "2d20kh", disadvantage: "2d20kl" }[kind] ?? "1d20";
  return [dice, mod === null ? "" : signed(mod), bonus.startsWith("-") ? `−${bonus.slice(1).trim()}` : bonus ? `+${bonus}` : ""].filter(Boolean).join(" ");
}

export function initiativeContext(actor, state = {}) {
  const combat = globalThis.game?.combat;
  const combatant = combatantForActor(actor, combat);
  // A companion acts on its master's turn: no initiative of its own to roll.
  if (!combat || !combatant || combatant.isSeat) return null;
  const needsRoll = combatant.initiative === null || combatant.initiative === undefined;
  if (combat.started && !needsRoll) return null;
  const user = globalThis.game?.user;
  const i18n = globalThis.game?.i18n;
  const L = key => i18n?.localize?.(`ARCHUD.ActionHud.Initiative.${key}`) ?? key;
  const F = (key, data) => i18n?.format?.(`ARCHUD.ActionHud.Initiative.${key}`, data) ?? key;
  const kinds = KINDS.map(id => ({ id, label: L(`Mode.${id}`) }));
  const usual = needsRoll ? initiativeMode(actor) : "normal";
  const chosen = kinds.find(kind => kind.id === (state.initiativeKind || usual)) ?? kinds[0];
  const combatants = Array.from(combat.combatants ?? []);
  const pending = combatants.filter(entry => (entry.initiative === null || entry.initiative === undefined) && (user?.isGM || entry.visible !== false));
  const others = pending.filter(entry => entry.id !== combatant.id).length;
  const order = Array.from(combat.turns ?? combatants);
  const place = order.findIndex(entry => entry.id === combatant.id) + 1;
  const npcs = user?.isGM ? combatants.filter(entry => entry.isNPC && (entry.initiative === null || entry.initiative === undefined) && !entry.isDefeated).length : 0;
  return {
    kind: "roll",
    rollKind: { id: chosen.id, label: chosen.label },
    kinds: kinds.map(kind => ({ id: kind.id, label: kind.label, hint: kind.id === usual && usual !== "normal" ? L("Usual") : "", on: kind.id === chosen.id })),
    kindsOpen: needsRoll && Boolean(state.initiativeKindsOpen),
    combatantId: combatant.id,
    needsRoll,
    rolled: !needsRoll,
    value: needsRoll ? null : Math.floor(Number(combatant.initiative)),
    canRoll: needsRoll && Boolean(combatant.isOwner || user?.isGM),
    formula: initiativeFormula(actor, state) || initiativeFormula(actor, { ...state, initiativeBonus: "" }),
    bonus: String(state.initiativeBonus ?? ""),
    prompt: L(combat.started ? "Late" : "Prompt"),
    phase: needsRoll || !place ? "" : F("Place", { number: place, range: order.length }),
    status: others ? F("WaitingFor", { count: others }) : L(combat.started ? "Joining" : "AllIn"),
    npcs,
    npcLabel: npcs ? F("RollNpcs", { count: npcs }) : ""
  };
}

/** dnd5e's initiative roll with a bonus or penalty added: to its d20, or to the score where the table uses fixed scores. */
function rollWithBonus(actor, options, bonus) {
  const config = actor.getInitiativeRollConfig?.(options);
  const Dice = globalThis.CONFIG?.Dice ?? {};
  if (!config || !Dice.D20Roll) return null;
  const fixed = config.options?.fixed;
  if (fixed !== undefined && fixed !== null) return new Dice.BasicRoll(joined(String(fixed), bonus), config.data, config.options);
  return new Dice.D20Roll(joined(["1d20", ...(config.parts ?? [])].join(" + "), bonus), config.data, config.options);
}

/** Roll this creature's initiative through dnd5e's own encounter roll: with advantage or disadvantage when picked, and a bonus. */
export async function rollInitiativeWith(actor, mode, { bonus = "", combat = globalThis.game?.combat } = {}) {
  const combatant = combatantForActor(actor, combat);
  if (!combat || !combatant) return null;
  const forced = KINDS.includes(mode) && mode !== initiativeMode(actor);
  const options = forced ? { advantage: mode === "advantage", disadvantage: mode === "disadvantage" } : {};
  const roll = bonus ? rollWithBonus(actor, options, bonus) : forced ? actor.getInitiativeRoll?.(options) : null;
  if (roll) actor._cachedInitiativeRoll = roll;
  try {
    return await combat.rollInitiative([combatant.id]);
  } finally {
    delete actor._cachedInitiativeRoll;
  }
}
