/**
 * Automatic reveals for the Study and mechanic modes. These run only on the primary GM's client, because the knowledge
 * store is a world setting.
 */
import { MODULE_ID, RECALL_FALSE, REVEAL_MODES, SAVE_KEYS, number, setting } from "./constants.mjs";
import { isPartyMember, list, playersCanSeeName } from "./dnd5e.mjs";
import { speakerActor } from "./damage-relay.mjs";
import { isLeadWindow } from "./windows.mjs";
import { askQuestion } from "./recall-ask.mjs";
import { creatureKey, factText, inventLie, isAlly, iwrSlug, knownFacts, nextRecallFacts, partyKey, recallOrder, revealFacts, revealMode } from "./target-intel.mjs";

const CATEGORY_FACT = Object.freeze({ vulnerability: "vulnerabilities", resistance: "resistances", immunity: "immunities" });
const escape = value => globalThis.foundry?.utils?.escapeHTML?.(String(value ?? "")) ?? String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]);

export function isPrimaryGM(user = globalThis.game?.user) {
  const active = globalThis.game?.users?.activeGM;
  // And of that GM's windows, one
  return (active ? active.id === user?.id : Boolean(user?.isGM)) && isLeadWindow();
}

export function resolveActor(ref) {
  if (!ref) return null;
  const resolved = globalThis.fromUuidSync?.(ref) ?? null;
  return resolved?.actor ?? (resolved?.documentName === "Actor" ? resolved : null);
}

export const rollerOf = message => speakerActor(message);

/** Only count rolls the players could actually see. */
export function visibleToPlayers(message) {
  if (!message) return false;
  if (message.blind) return false;
  const whisper = Array.from(message.whisper ?? []);
  if (!whisper.length) return true;
  return whisper.some(id => !globalThis.game?.users?.get?.(id)?.isGM);
}

/** What a Study check from the HUD was about: the creature and the DC. Null for any other message. */
export function studyOf(message) {
  const flags = message?.flags?.[MODULE_ID];
  return flags?.standard === "study" && flags.recall?.target ? flags.recall : null;
}

/** How far a check is from its DC: past it by 10 or more is a great success, 10 or more under it a bad failure. */
export function degreeOfSuccess(total, dc) {
  if (!Number.isFinite(Number(total)) || !Number.isFinite(Number(dc))) return null;
  const margin = Number(total) - Number(dc);
  return margin >= 10 ? "criticalSuccess" : margin >= 0 ? "success" : margin > -10 ? "failure" : "criticalFailure";
}

export function recallOutcome(message) {
  const roll = message?.rolls?.[0];
  return degreeOfSuccess(roll?.total, studyOf(message)?.dc ?? roll?.options?.target);
}

/** Facts to reveal for a Study check: 1 on a success, more when it beats the DC by 10. */
export function recallFactsFor(outcome, known, order) {
  if (outcome === "criticalSuccess") return nextRecallFacts(known, Math.max(1, number(setting("recallCriticalFacts", 2), 2)), order);
  if (outcome === "success") return nextRecallFacts(known, 1, order);
  return [];
}

/** With False information on a bad failure on Auto, a bad failure reveals what a success would (the next
 *  fact in the order), with a made-up value: fact → value. */
export function recallLiesFor(outcome, target, known, { order, rng = Math.random } = {}) {
  if (outcome !== "criticalFailure" || setting("recallFalse", RECALL_FALSE.OFF) !== RECALL_FALSE.AUTO) return null;
  const [fact] = nextRecallFacts(known, 1, order);
  if (!fact) return null;
  const lie = inventLie(target, fact, rng);
  return lie === null ? null : { [fact]: lie };
}

/** What a roll shows the players about a creature: its Armor Class once it's attacked, a save once it makes one. */
export function mechanicFactsFor(message) {
  if (message?.type === "attack") {
    const hit = list(message.system?.targets)[0] ?? null;
    const target = resolveActor(hit?.token) ?? resolveActor(hit?.actor);
    const roller = rollerOf(message);
    if (!target || isAlly(target, null) || !isPartyMember(roller)) return null;
    return { target, roller, facts: ["ac"] };
  }
  if (message?.type === "save") {
    const creature = rollerOf(message);
    if (!creature || isAlly(creature, null)) return null;
    const save = String(message.system?.ability ?? "");
    return SAVE_KEYS.includes(save) ? { target: creature, roller: null, facts: [save] } : null;
  }
  return null;
}

/**
 * What damage met on a creature: dnd5e marks each part of it that a vulnerability, resistance or immunity changed, by the
 * damage type itself or by a wider one (nonmagical physical, all damage).
 */
export function damageFacts(damages) {
  const facts = new Set();
  for (const part of list(damages)) {
    for (const [category, fact] of Object.entries(CATEGORY_FACT)) {
      if ((part?.active?.type?.[category] || part?.active?.all?.[category]) && part.type) facts.add(`${fact}:${iwrSlug(part.type)}`);
      for (const [wide, found] of Object.entries(part?.active?.special ?? {})) if (found?.[category]) facts.add(`${fact}:${iwrSlug(wide)}`);
    }
  }
  return [...facts];
}

const factLabel = fact => {
  const [category, detail] = fact.split(":");
  const name = category[0].toUpperCase() + category.slice(1);
  return detail ? `${name} (${detail.replace(/-/g, " ")})` : name;
};

/** The whisper a reveal sends the roller's owners and the GMs; a false reveal's reads the same, and the GMs get a
 *  second one naming the made-up values. */
export async function announce(target, facts, roller, lies = null) {
  if (!setting("announceReveals", true) || !facts.length || !globalThis.ChatMessage?.create) return;
  const labels = facts.map(factLabel);
  const owners = Array.from(globalThis.game?.users ?? []).filter(user => !user.isGM && roller?.testUserPermission?.(user, "OWNER")).map(user => user.id);
  const gms = Array.from(globalThis.game?.users ?? []).filter(user => user.isGM).map(user => user.id);
  const token = target.token ?? target.getActiveTokens?.()[0]?.document ?? null;
  const hidden = token && !playersCanSeeName(token);
  const name = escape(hidden ? globalThis.game?.i18n?.localize?.("ARCHUD.ActionHud.TargetPanel.UnknownName") ?? "Unknown Creature" : target.name ?? "the creature");
  await globalThis.ChatMessage.create({
    content: `<p><strong>Target intel</strong> · ${name}: ${labels.map(escape).join(", ")} now shows in the HUD.</p>`,
    whisper: owners.length ? [...owners, ...gms] : [],
    speaker: { alias: "Action HUD" },
    flags: { [MODULE_ID]: { intelNotice: true } }
  });
  const made = Object.entries(lies ?? {}).filter(([fact]) => facts.includes(fact));
  if (!made.length || !gms.length) return;
  const who = escape(roller?.name ?? "the party");
  const told = made.map(([fact, value]) => `${escape(factLabel(fact))} ${escape(factText(fact, value))}`).join(", ");
  await globalThis.ChatMessage.create({
    content: `<p><strong>Target intel</strong> · ${escape(target.name ?? "")}: false information in ${who}'s HUD: ${told}.</p>`,
    whisper: gms,
    speaker: { alias: "Action HUD" },
    flags: { [MODULE_ID]: { intelNotice: true, falseIntel: true } }
  });
}

/**
 * What a Study check reveals, and the whisper it sends: the picked fact (or the next in the order) on a success, more
 * when it beats the DC by 10, a made-up value on a bad failure with False information on Auto. With it Off, a bad
 * failure is left to the GM (onQuestion) for the fact a success would have given.
 */
export async function recallReveal({ target, roller, party, outcome, picked = null, onQuestion = null }) {
  const known = knownFacts(party, creatureKey(target));
  const pick = picked && !known.includes(picked) ? picked : null;
  const order = pick ? [pick, ...recallOrder().filter(fact => fact !== pick)] : undefined;
  if (outcome === "criticalFailure" && onQuestion && setting("recallFalse", RECALL_FALSE.OFF) !== RECALL_FALSE.AUTO) {
    const [fact] = nextRecallFacts(known, 1, order);
    if (fact) await onQuestion(fact);
    return [];
  }
  const lies = recallLiesFor(outcome, target, known, { order });
  const facts = lies ? Object.keys(lies) : recallFactsFor(outcome, known, order);
  const added = await revealFacts(target, facts, { party, lies });
  await announce(target, added, roller, lies);
  return added;
}

export async function handleIntelMessage(message) {
  if (!isPrimaryGM()) return null;
  if (message?.flags?.[MODULE_ID]?.intelNotice) return null;
  const mode = revealMode();
  if (![REVEAL_MODES.RECALL, REVEAL_MODES.MECHANIC].includes(mode)) return null;
  if (mode === REVEAL_MODES.RECALL) {
    const study = studyOf(message);
    if (!study) return null;
    const target = resolveActor(study.target);
    const roller = rollerOf(message);
    if (!target || target.type !== "npc" || isAlly(target, null) || !isPartyMember(roller)) return null;
    // With Players choose what they learn, the roller's pick (recall-ask.mjs) decides what this check reveals.
    if (setting("recallAsk", false) === true) return null;
    const party = partyKey(roller);
    return recallReveal({ target, roller, party, outcome: recallOutcome(message),
      onQuestion: fact => askQuestion({ target, targetRef: study.target, roller, party, fact, asked: false }) });
  }

  if (!visibleToPlayers(message)) return null;
  const found = mechanicFactsFor(message);
  if (!found) return null;
  return learn(found.target, found.facts, found.roller);
}

async function learn(target, facts, roller = null) {
  const added = await revealFacts(target, facts, { party: roller ? partyKey(roller) : partyKey(null) });
  if (setting("announceMechanicReveals", false)) await announce(target, added, roller);
  return added;
}

const met = new WeakMap();
/** Damage has been applied: what it met on the creature is now known (mechanic mode). */
export async function handleDamage(actor) {
  const facts = met.get(actor) ?? [];
  met.delete(actor);
  if (!facts.length || revealMode() !== REVEAL_MODES.MECHANIC || !globalThis.game?.user?.isGM || isAlly(actor, null)) return null;
  return learn(actor, facts);
}

export function registerIntelHooks() {
  globalThis.Hooks.on("createChatMessage", message => {
    handleIntelMessage(message).catch(error => console.error(`${MODULE_ID} | Target intel reveal failed`, error));
  });
  globalThis.Hooks.on("dnd5e.calculateDamage", (actor, damages) => { met.set(actor, damageFacts(damages)); });
  globalThis.Hooks.on("dnd5e.applyDamage", actor => { handleDamage(actor).catch(error => console.error(`${MODULE_ID} | Target intel reveal failed`, error)); });
}
