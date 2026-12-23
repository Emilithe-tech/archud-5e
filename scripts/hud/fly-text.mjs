/**
 * Fly text on the HUD's portraits when a roll resolves: HIT, MISS, CRITICAL HIT!!!, CRITICAL MISS!!! for attacks, SUCCESS
 * or FAILURE for saves and checks with a DC. It lands on the portrait of the creature the roll was against when that's
 * the hero or the target on screen, otherwise on the roller's. Respects dnd5e's attack roll and challenge visibility
 * settings, blind rolls and Dice So Nice (waits for the dice to land).
 */
import { resultsVisible } from "./chat.mjs";
import { speakerActor } from "./damage-relay.mjs";
import { list } from "./dnd5e.mjs";
import { attackDegree } from "./incoming.mjs";

const L = key => globalThis.game?.i18n?.localize?.(key) ?? key;
const sameRef = (a, b) => Boolean(a && b && String(a) === String(b));

/** A roll's result: what an attack did to its first target, whether a save or check met its DC. Null without one. */
export function rollOutcome(message) {
  const roll = message?.rolls?.[0];
  if (!roll) return null;
  if (message.type === "attack") {
    if (roll.isCritical) return "criticalSuccess";
    if (roll.isFumble) return "criticalFailure";
    const degree = attackDegree(message, message);
    return degree === "s" ? "success" : degree === "f" ? "failure" : null;
  }
  if (!["save", "check"].includes(message.type)) return null;
  if (message.system?.forceSuccess) return "success";
  const target = Number(roll.options?.target);
  return Number.isFinite(target) && target > 0 ? (Number(roll.total) >= target ? "success" : "failure") : null;
}

/** What to show for a chat message, and on whose portrait ("hero" or "target"), or null. */
export function rollFlyText(message, { hero = null, target = null, targetToken = null } = {}) {
  const outcome = rollOutcome(message);
  if (!outcome || message.isContentVisible === false || message.blind || !resultsVisible(message)) return null;
  const roller = speakerActor(message)?.uuid ?? null;
  const against = message.type === "attack" ? list(message.system?.targets)[0] ?? null : null;
  const isHero = ref => sameRef(ref, hero?.uuid);
  const isTarget = ref => sameRef(ref, target?.uuid);
  const againstTarget = isTarget(against?.actor) || sameRef(against?.token, targetToken?.document?.uuid ?? targetToken?.uuid);
  let where = null;
  if (against && isHero(against.actor)) where = "hero";
  else if (against && againstTarget) where = "target";
  else if (isHero(roller)) where = "hero";
  else if (isTarget(roller)) where = "target";
  if (!where) return null;
  const key = message.type === "attack" ? { criticalSuccess: "CritHit", success: "Hit", failure: "Miss", criticalFailure: "CritMiss" }[outcome] : outcome;
  const critical = outcome === "criticalSuccess" || outcome === "criticalFailure";
  const text = L(`ARCHUD.ActionHud.DnD.Fly.${key}`);
  return { where, text: critical ? `${text}!!!` : text, outcome, critical };
}

const reducedMotion = () => Boolean(globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);

/** Wait for Dice So Nice to finish this message's dice, if it's going to show them. */
export function afterDice(message, timeout = 6000) {
  const dice = globalThis.game?.dice3d;
  if (!dice || !message?.rolls?.length || globalThis.game?.modules?.get?.("dice-so-nice")?.active === false) return Promise.resolve();
  return new Promise(resolve => {
    let id = null;
    const done = () => { if (id !== null) globalThis.Hooks?.off?.("diceSoNiceRollComplete", id); clearTimeout(timer); resolve(); };
    const timer = setTimeout(done, timeout);
    id = globalThis.Hooks?.on?.("diceSoNiceRollComplete", messageId => { if (messageId === message.id) done(); }) ?? null;
  });
}

/**
 * Float the text over a portrait. The layer lives on the HUD's root element, not inside a part, so the re-render that
 * the new chat message causes doesn't wipe it mid-flight.
 */
export function showFlyText(root, fly, { scale = 1 } = {}) {
  const art = root?.querySelector?.(fly.where === "hero" ? ".ah-hero .ah-art" : ".ah-tgt .ah-art:not(.ah-init-art)");
  if (!art) return null;
  const box = art.getBoundingClientRect(), frame = root.getBoundingClientRect();
  const layer = document.createElement("div");
  layer.className = `ah-fly o-${fly.outcome} ${fly.critical ? "crit" : ""} ${reducedMotion() ? "still" : ""}`;
  layer.setAttribute("aria-live", "polite");
  Object.assign(layer.style, {
    left: `${(box.left - frame.left) / scale}px`, top: `${(box.top - frame.top) / scale}px`,
    width: `${box.width / scale}px`, height: `${box.height / scale}px`
  });
  const word = document.createElement("span");
  word.textContent = fly.text;
  layer.append(word);
  root.append(layer);
  if (fly.critical && !reducedMotion()) {
    art.animate?.([{ transform: "translate(0, 0)" }, { transform: "translate(-4px, 1px)" }, { transform: "translate(4px, -1px)" }, { transform: "translate(-3px, 0)" }, { transform: "translate(2px, 1px)" }, { transform: "translate(0, 0)" }], { duration: 420, easing: "ease-out" });
  }
  const remove = () => layer.remove();
  layer.addEventListener("animationend", event => { if (event.target === word) remove(); });
  setTimeout(remove, fly.critical ? 3200 : 2400);
  return layer;
}
