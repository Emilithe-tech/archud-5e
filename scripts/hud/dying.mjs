/**
 * Death saving throws in combat. At 0 Hit Points a character's hero panel shows the three failures and three successes
 * with the save to roll, and the last save's result for the rest of the turn. The roll is dnd5e's own, which counts it,
 * wakes the character on a 20 and stabilizes on the third success.
 *
 * What dnd5e leaves to the table: taking damage at 0 Hit Points is a failed save (two for a critical hit), and damage
 * that leaves as much over as the Hit Point maximum kills outright. The GM can turn that off (world setting autoDying).
 */
import { MODULE_ID, number, setting } from "./constants.mjs";
import { attributesOf, hasCondition, hitPoints, list } from "./dnd5e.mjs";

const whole = value => Math.max(0, Math.round(number(value)));
const L = key => globalThis.game?.i18n?.localize?.(key) ?? key;
const F = (key, data) => globalThis.game?.i18n?.format?.(key, data) ?? key;
const D = key => `ARCHUD.ActionHud.Dying.${key}`;
const SAVES = 3;

/** Death saves so far, for a character at 0 Hit Points; null while it is up, or for a creature that just dies. */
export function dyingState(actor) {
  if (actor?.type !== "character") return null;
  const hp = hitPoints(actor);
  const death = attributesOf(actor).death;
  if (!death || !hp.max || hp.value > 0) return null;
  const failures = Math.min(SAVES, whole(death.failure)), successes = Math.min(SAVES, whole(death.success));
  const dead = failures >= SAVES || hasCondition(actor, "dead");
  const stable = !dead && (hasCondition(actor, "stable") || Boolean(actor.getFlag?.(MODULE_ID, "stable")));
  return { failures, successes, dead, stable, max: SAVES };
}

/** Which turn of which encounter it is: a death save's result shows for the rest of the turn it was rolled in. */
export function turnKey(combat = globalThis.game?.combat) {
  return combat ? `${combat.id}:${number(combat.round)}:${number(combat.turn)}` : "";
}

/** Roll the death save with dnd5e and say what it did. */
export async function rollDeathSave(actor, options = {}) {
  const before = dyingState(actor);
  if (!before || before.dead) return null;
  const rolls = await actor.rollDeathSave?.(options, { configure: false }, {});
  const roll = rolls?.[0] ?? null;
  if (!roll) return null;
  const critical = Boolean(roll.isCritical), fumble = Boolean(roll.isFumble);
  const success = number(roll.total) >= number(roll.options?.target, 10);
  const successes = before.successes + (success ? 1 : 0);
  const outcome = critical ? "revive" : success && successes >= SAVES ? "stable" : !success && before.failures + (fumble ? 2 : 1) >= SAVES ? "death" : "";
  if (outcome === "stable" && actor.isOwner) await actor.setFlag?.(MODULE_ID, "stable", true);
  return { actorId: actor.id, key: turnKey(), total: whole(roll.total), success, critical, fumble, outcome };
}

/** Whether a creature with Survivor or the like gets anything else here is the sheet's business; this only shows the count. */
export function dyingContext(actor, { recovery = null, turn = null } = {}) {
  const state = dyingState(actor);
  if (!state) return null;
  const result = recovery && recovery.actorId === actor.id && recovery.key === turnKey() ? recovery : null;
  const waiting = Boolean(turn?.inCombat && !turn.yours && globalThis.game?.combat?.started);
  const pips = (count, last) => Array.from({ length: SAVES }, (_, index) => ({ on: index < count, was: false, death: last && index === SAVES - 1 }));
  const said = result ? (result.critical ? "Revived" : result.fumble ? "TwoFailures" : result.success ? "Success" : "Failure") : "";
  return {
    value: state.failures, max: SAVES, dc: 10, dead: state.dead, stable: state.stable,
    pips: pips(state.failures, true), wounded: pips(state.successes, false),
    dyingTip: F(D("FailuresTip"), { value: state.failures }), woundedTip: F(D("SuccessesTip"), { value: state.successes }),
    note: L(D(state.dead ? "NoteDead" : state.stable ? "NoteStable" : "Note")),
    heroic: null,
    recover: state.dead || state.stable || result ? null : { dc: 10, disabled: waiting, tip: L(D(waiting ? "SaveWait" : "SaveTip")) },
    result: result ? { degree: L(D(said)), tone: result.success ? "good" : "bad", total: result.total, dc: 10, change: result.outcome ? L(D(`Outcome.${result.outcome}`)) : "" } : null
  };
}

/* ---------- damage at 0 Hit Points ---------- */

const automatic = () => Boolean(setting("autoDying", true));

/** Damage at 0 Hit Points: a failed death save, two for a critical hit; death outright at the Hit Point maximum or more. */
export function damageWhileDown(actor, amount, updates, options = {}) {
  if (actor?.type !== "character" || !automatic() || !(amount > 0)) return false;
  const hp = attributesOf(actor).hp ?? {};
  const death = attributesOf(actor).death;
  if (!death) return false;
  const max = hitPoints(actor).max;
  const through = amount - number(hp.temp);
  if (number(hp.value) > 0) {
    // dropped: what is left over after 0 kills when it is the maximum or more
    if (max > 0 && through - number(hp.value) >= max) updates["system.attributes.death.failure"] = SAVES;
    return true;
  }
  if (through <= 0 || number(death.failure) >= SAVES) return false;
  const rolls = list(options?.originatingMessage?.rolls);
  const critical = rolls.some(roll => roll?.isCritical || roll?.options?.isCritical);
  updates["system.attributes.death.failure"] = max > 0 && through >= max ? SAVES : Math.min(SAVES, number(death.failure) + (critical ? 2 : 1));
  return true;
}

export function registerDyingAutomation() {
  Hooks.on("dnd5e.preApplyDamage", (actor, amount, updates, options) => { damageWhileDown(actor, amount, updates, options); });
  // back up, or hurt again: no longer stable
  Hooks.on("updateActor", (actor, changes, options, userId) => {
    if (userId !== globalThis.game?.user?.id || !actor.getFlag?.(MODULE_ID, "stable")) return;
    const hp = changes?.system?.attributes?.hp?.value, failed = changes?.system?.attributes?.death?.failure;
    if (number(hp) > 0 || number(failed) > 0) actor.unsetFlag(MODULE_ID, "stable").catch(() => {});
  });
}
