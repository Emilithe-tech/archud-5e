import { AVAILABILITY, number, setting } from "./constants.mjs";
import { attackWays, combatantForActor, creditFor, getCombatEconomy, isActiveCombatant, loadingRule, settle, spellTurnRule, standCost, standsIn, turnProfile } from "./economy.mjs";
import { configLabel, isIncapacitated, legendary } from "./dnd5e.mjs";
import { chosenOption } from "./spells.mjs";

const result = (state, reason = "") => ({ state, reason, available: state === AVAILABILITY.AVAILABLE });
const T = (key, data, fallback) => {
  const id = `ARCHUD.ActionHud.DnD.${key}`;
  const text = data ? globalThis.game?.i18n?.format?.(id, data) : globalThis.game?.i18n?.localize?.(id);
  return text && text !== id ? text : fallback;
};

/** The way a spell is cast as chosen; what follows from it (Hex's extra damage) needs no slot. */
export function chosenCastOption(action, selections = {}) {
  const option = chosenOption(action?.castOptions ?? [], selections);
  const choice = action?.choices?.find?.(entry => entry?.id && entry.id === (selections?.activity || action.activityId));
  if (!choice || choice.slot !== false || (option && !option.slot)) return option;
  return { index: 0, level: number(action.rank), ...option, key: "", slot: false, usable: choice.enough !== false, uses: choice.uses ?? null };
}

/** Remembered choices without a version of the spell that is spent: a free casting used up, or a slot when none are left. */
export function livePicks(action, selections = {}) {
  const choice = action?.kind === "spell" ? action.choices?.find?.(entry => entry?.id && entry.id === selections?.activity) : null;
  if (!choice || (choice.slot ? action.castOptions?.some(option => option.usable) : choice.enough !== false)) return selections;
  const { activity, ...rest } = selections;
  return rest;
}

/** The cost an action has as chosen in the composer: an attack's by how it is made, a spell's by the version cast. */
export function resolvedCost(action, selections = {}, { actor = null, economy = null } = {}) {
  let cost = { ...(action?.cost ?? { type: "action", actions: 1 }) };
  const choice = action?.choices?.find?.(entry => entry?.id && entry.id === selections?.activity);
  if (choice?.cost) cost = { ...choice.cost };
  if (action?.kind === "strike" && action.attack && economy) {
    const { pick } = attackWays(economy, actor, action, { selections });
    if (["part", "nick"].includes(pick) || pick.startsWith("extra:")) return { type: "free", actions: 0, part: true };
    if (["action", "bonus", "reaction"].includes(pick)) return { type: pick, actions: 1 };
    return cost;
  }
  if (action?.kind === "strike" && action.attack && ["bonus", "reaction"].includes(selections?.as)) return { type: selections.as, actions: 1 };
  if (economy?.active && ["action", "bonus"].includes(cost.type) && creditFor(economy, { ...action, cost }, selections)) return { type: "free", actions: 0, part: true };
  return cost;
}

/** Shared yes/no (with a reason) for every HUD button, the composer and execution. */
export function evaluateActionAvailability({ actor, action, selections = {}, combat = globalThis.game?.combat, override = null } = {}) {
  const user = globalThis.game?.user;
  if (!actor) return result(AVAILABILITY.UNAVAILABLE, "No actor selected.");
  if (!actor.isOwner && !user?.isGM) return result(AVAILABILITY.UNAVAILABLE, "You don't own this creature.");
  if (!action) return result(AVAILABILITY.UNAVAILABLE, "That action is no longer available.");
  if (action.kind === "macro") return result(AVAILABILITY.AVAILABLE);
  if (action.disabled) return result(AVAILABILITY.UNAVAILABLE, action.disabledReason || "Unavailable right now.");

  const cost = override ?? action.cost ?? { type: "action" };
  const incapacitated = isIncapacitated(actor);
  if (incapacitated && ["action", "bonus", "reaction", "legendary"].includes(cost.type)) {
    const name = globalThis.game?.i18n?.localize?.(globalThis.CONFIG?.DND5E?.conditionTypes?.[incapacitated]?.name ?? "") || configLabel("conditionTypes", incapacitated) || incapacitated;
    return result(AVAILABILITY.UNAVAILABLE, T("CantActWhile", { condition: name }, `Can't act: ${name}`));
  }
  const option = action.kind === "spell" ? chosenCastOption(action, selections) : null;
  if (action.kind === "spell" && !option?.usable) return result(AVAILABILITY.UNAVAILABLE, option?.slot ? T("NoSlots", null, "No spell slots left") : T("NoUses", null, "No uses left"));

  if (cost.type === "legendary") {
    const pool = legendary(actor).actions;
    const need = Math.max(1, number(cost.actions, 1));
    if (setting("enforceEconomy", true) && pool && pool.value < need) return result(AVAILABILITY.UNAVAILABLE, T("LegendaryLeft", { count: pool.value }, `${pool.value} legendary actions left`));
    // they come after another creature's turn, never on its own
    const seat = combatantForActor(actor, combat);
    if (setting("enforceEconomy", true) && seat && isActiveCombatant(seat, combat)) return result(AVAILABILITY.UNAVAILABLE, T("NotOwnTurn", null, "After another creature's turn"));
    return result(AVAILABILITY.AVAILABLE);
  }

  const enforce = setting("enforceEconomy", true);
  const combatant = combatantForActor(actor, combat);
  if (!enforce || !combatant) return result(AVAILABILITY.AVAILABLE);
  const economy = getCombatEconomy(actor, combat);
  if (!economy) return result(AVAILABILITY.AVAILABLE);
  const onTurn = isActiveCombatant(combatant, combat);
  const chosen = override ?? resolvedCost(action, selections, { actor, economy });
  if (["action", "bonus"].includes(chosen.type) && !onTurn) return result(AVAILABILITY.UNAVAILABLE, T("NotYourTurn", null, "It isn't your turn."));
  if (chosen.type === "bonus" && economy.bonus < 1) return result(AVAILABILITY.UNAVAILABLE, T("NoBonus", null, "Bonus action used"));
  if (chosen.type === "action" && economy.actions < 1) return result(AVAILABILITY.UNAVAILABLE, T("NoAction", null, "Action used"));
  if (chosen.type === "reaction" && economy.reactions < 1) return result(AVAILABILITY.UNAVAILABLE, T("NoReaction", null, "Reaction used"));
  if (action.stands && setting("trackMovement", true) && economy.movement < standCost(economy) - 0.01) return result(AVAILABILITY.UNAVAILABLE, T("NoMovement", { feet: standCost(economy) }, `Needs ${standCost(economy)} ft of movement`));
  return result(AVAILABILITY.AVAILABLE);
}

/** Availability of an action's card: available when any choice its composer offers is. */
export function cardAvailability({ actor, action, combat = globalThis.game?.combat } = {}) {
  const base = evaluateActionAvailability({ actor, action, selections: {}, combat });
  if (base.available || !action?.configurable) return base;
  const choices = action.kind === "spell" ? (action.castOptions ?? []).map((option, index) => ({ castOption: index }))
    : action.kind === "strike" && action.attack ? [{ as: "bonus" }].filter(() => turnProfile(actor).bonus.some(source => !source.unarmed || action.unarmed)) : [];
  for (const selections of choices) if (evaluateActionAvailability({ actor, action, selections, combat }).available) return result(AVAILABILITY.AVAILABLE);
  return base;
}

/** What a spell or a Loading weapon runs into this turn, to dim it and say why. It can still be used. */
export function spellWarning(economy, action, selections = {}) {
  if (action?.kind === "strike") return loadingRule(economy, action.ownerActor ?? economy?.combatant?.actor ?? null, action, selections);
  if (action?.kind !== "spell") return "";
  const option = chosenCastOption(action, selections);
  return spellTurnRule(economy, action, { slotLevel: option?.slot ? option.level : 0 });
}
export { settle, standsIn };
