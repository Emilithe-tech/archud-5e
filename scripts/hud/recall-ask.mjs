/**
 * Players choose what they learn: after a Study check the roller picks the fact they want to know, in the
 * HUD's composer (a dialog without the HUD). The pick goes to the primary GM's window over the module socket, which
 * reveals it by the check's result. A bad failure (10 or more under the DC) on a picked fact, with False information off, becomes a question: a GM-only message the GM answers from chat or from the Questions list with a made-up value,
 * by writing one in Intel, or with nothing.
 */
import { INTEL_FACT_IDS, IWR_KEYS, LIE_CONDITIONS, LIE_DAMAGE_TYPES, MODULE_ID, REVEAL_MODES, setting } from "./constants.mjs";
import { announce, isPrimaryGM, recallOutcome, recallReveal, resolveActor, rollerOf, studyOf } from "./intel-hooks.mjs";
import { defenses, hitPoints, isPartyMember } from "./dnd5e.mjs";
import { creatureKey, factText, factValue, inventLie, isAlly, knownFacts, partyKey, revealMode, setFact } from "./target-intel.mjs";
import { isLeadWindow } from "./windows.mjs";

const SOCKET = `module.${MODULE_ID}`;
const L = key => globalThis.game?.i18n?.localize?.(key) ?? key;
const F = (key, data) => globalThis.game?.i18n?.format?.(key, data) ?? key;
const escape = value => globalThis.foundry?.utils?.escapeHTML?.(String(value ?? "")) ?? String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]);

/** A fact's full name: Hit Points, Dexterity, Vulnerabilities. */
export const factName = fact => L(`ARCHUD.ActionHud.DnD.FactName.${fact}`);

export function asking() {
  return setting("recallAsk", false) === true && revealMode() === REVEAL_MODES.RECALL;
}

/** The creature and roller a Study check is about, when the party may ask about it. */
export function askable(message) {
  const study = studyOf(message);
  if (!study) return null;
  const target = resolveActor(study.target);
  const roller = rollerOf(message);
  if (!target || target.type !== "npc" || isAlly(target, null) || !isPartyMember(roller)) return null;
  return { target, roller, targetRef: study.target ?? target.uuid };
}

/* ---------- the roller's side ---------- */

/** The roller's lead window asks: in the HUD when it shows that creature, else a dialog. Sends the pick (null: none). */
export async function promptAsk(message) {
  if (!asking() || !isLeadWindow() || message?.author?.id !== globalThis.game?.user?.id) return false;
  const about = askable(message);
  if (!about) return false;
  const hud = globalThis.game?.arcHud?.hud;
  if (hud?.openAsk?.({ messageId: message.id, target: about.targetRef, roller: about.roller })) return true;
  const fact = await askDialog(about);
  sendAsk(message.id, fact);
  return true;
}

async function askDialog({ target, roller }) {
  const known = new Set(knownFacts(partyKey(roller), creatureKey(target)));
  const open = INTEL_FACT_IDS.filter(fact => !known.has(fact));
  const dialog = globalThis.foundry?.applications?.api?.DialogV2;
  if (!open.length || !dialog?.wait) return null;
  try {
    return await dialog.wait({
      window: { title: L("ARCHUD.ActionHud.DnD.RecallKnowledge") },
      content: `<p>${escape(L("ARCHUD.ActionHud.DnD.AskAbout"))}</p>`,
      buttons: open.map(fact => ({ action: fact, label: factName(fact) })),
      rejectClose: false
    });
  } catch {
    return null;
  }
}

export function sendAsk(messageId, fact) {
  const data = { type: "recallAsk", messageId, fact: INTEL_FACT_IDS.includes(fact) ? fact : null, user: globalThis.game?.user?.id };
  if (isPrimaryGM()) return resolveAsk(data);
  globalThis.game?.socket?.emit?.(SOCKET, data);
  return null;
}

/* ---------- the GM's side ---------- */

/** Reveal what the roller asked about, by the check's result; once per check. */
export async function resolveAsk({ messageId, fact = null, user = null } = {}) {
  if (!isPrimaryGM()) return null;
  const message = globalThis.game?.messages?.get?.(messageId);
  if (!message || message.flags?.[MODULE_ID]?.asked) return null;
  if (user && message.author?.id && message.author.id !== user) return null;
  const about = askable(message);
  if (!about) return null;
  await message.update?.({ [`flags.${MODULE_ID}.asked`]: fact ?? "order" });
  const party = partyKey(about.roller);
  const outcome = recallOutcome(message);
  return recallReveal({ target: about.target, roller: about.roller, party, outcome, picked: fact,
    onQuestion: picked => askQuestion({ target: about.target, targetRef: about.targetRef, roller: about.roller, party, fact: picked }) });
}

/** A question as a line of text, with its answer once it has one. Without Players choose what they learn the roller
 *  didn't ask: the fact is the one a success would have given. */
export function questionText(question, answer = null) {
  const words = question.asked === false ? "ARCHUD.ActionHud.DnD.Question.Missed" : "ARCHUD.ActionHud.DnD.Question.Asks";
  const asked = F(words, { name: question.asker, creature: question.creature, fact: factName(question.fact) });
  if (answer === null) return asked;
  return `${asked} ${answer ? F("ARCHUD.ActionHud.DnD.Question.Told", { value: answer }) : L("ARCHUD.ActionHud.DnD.Question.ToldNothing")}`;
}

function questionContent(question, answer = null) {
  const buttons = answer === null ? `<div class="archud-qacts">${["make", "write", "none"].map(kind => `<button type="button" data-archud-answer="${kind}">${escape(L(`ARCHUD.ActionHud.DnD.Question.${kind}`))}</button>`).join("")}</div>` : "";
  return `<p>${escape(questionText(question, answer))}</p>${buttons}`;
}

/** A bad failure left to the GM, on the picked fact or the one a success would have given: a message only the
 *  GMs see. */
export async function askQuestion({ target, targetRef, roller, party, fact, asked = true }) {
  const gms = Array.from(globalThis.game?.users ?? []).filter(user => user.isGM).map(user => user.id);
  if (!gms.length || !globalThis.ChatMessage?.create) return null;
  const question = { target: targetRef, roller: roller?.uuid ?? "", party, fact, asker: roller?.name ?? "", creature: target.name ?? "", status: "open", answer: "" };
  if (!asked) question.asked = false;
  return globalThis.ChatMessage.create({
    content: questionContent(question), whisper: gms, speaker: { alias: "Action HUD" },
    flags: { [MODULE_ID]: { intelNotice: true, question } }
  });
}

export const questionOf = message => message?.flags?.[MODULE_ID]?.question ?? null;

/** The questions waiting for the GM, oldest first. */
export function openQuestions() {
  if (!globalThis.game?.user?.isGM) return [];
  return Array.from(globalThis.game?.messages?.contents ?? globalThis.game?.messages ?? []).filter(message => questionOf(message)?.status === "open");
}

const subjectOf = question => {
  const subject = resolveActor(question?.target);
  return subject;
};

/** Answer a question: a made-up value (make), a given value (lie; the real one is the truth), or nothing (none). The
 *  roller gets the whisper a success sends. */
export async function answerQuestion(messageId, { make = false, lie = undefined, none = false } = {}) {
  if (!globalThis.game?.user?.isGM) return false;
  const message = globalThis.game?.messages?.get?.(messageId);
  const question = questionOf(message);
  if (!question || question.status !== "open") return false;
  const target = subjectOf(question);
  if (!target) return false;
  let answer = "";
  if (!none) {
    const value = make ? inventLie(target, question.fact) : lie;
    await setFact(target, question.fact, { party: question.party, lie: value });
    answer = factText(question.fact, value);
    await announce(target, [question.fact], resolveActor(question.roller));
  }
  await message.update({ content: questionContent(question, answer), [`flags.${MODULE_ID}.question.status`]: "answered", [`flags.${MODULE_ID}.question.answer`]: answer });
  return true;
}

/** A fresh made-up value for a question's fact, for the Questions list to start from. */
export function questionDraft(question) {
  const target = subjectOf(question);
  return target ? inventLie(target, question.fact) : null;
}

/** A question as the Questions list shows it. */
export function questionRow(message, draft) {
  const question = questionOf(message);
  const target = subjectOf(question);
  if (!question || !target) return null;
  const iwr = IWR_KEYS.includes(question.fact);
  const hp = hitPoints(target);
  const real = question.fact === "hp" ? `${hp.value}/${hp.max}`
    : iwr ? (defenses(target)[question.fact] ?? []).map(entry => entry.label).join(", ") || L("ARCHUD.ActionHud.DnD.None") : factText(question.fact, factValue(target, question.fact));
  const entry = iwr && Array.isArray(draft) ? draft[0] ?? null : null;
  return {
    id: message.id, name: target.name, img: target.prototypeToken?.texture?.src || target.img || "", asker: question.asker, fact: factName(question.fact), real, iwr,
    value: iwr ? Number(entry?.value) || 0 : question.fact === "hp" ? Number(draft) || 0 : factText(question.fact, draft),
    hasValue: false, step: question.fact === "hp" ? 5 : 1,
    options: iwr ? [{ value: "", label: L("ARCHUD.ActionHud.DnD.None"), on: !entry }, ...damageTypes(entry?.type, question.fact).map(type => ({ value: type, label: type.replace(/-/g, " "), on: type === entry?.type }))] : []
  };
}

const damageTypes = (current, fact) => [...new Set([current, ...(fact === "conditions" ? LIE_CONDITIONS : LIE_DAMAGE_TYPES)].filter(Boolean))];

/* ---------- wiring ---------- */

function hearAsk(data) {
  if (data?.type === "recallAsk") void resolveAsk(data).catch(error => console.error(`${MODULE_ID} | Study question failed`, error));
}

function wireButtons(message, html) {
  if (!globalThis.game?.user?.isGM || questionOf(message)?.status !== "open") return;
  for (const button of html?.querySelectorAll?.("[data-archud-answer]") ?? []) {
    button.addEventListener("click", event => {
      event.preventDefault();
      void questionAction(message.id, button.dataset.archudAnswer);
    });
  }
}

/** A question's chat buttons: Make one up, Write it (the Intel editor on that fact), Tell nothing. */
export async function questionAction(messageId, kind) {
  if (kind === "make") return answerQuestion(messageId, { make: true });
  if (kind === "none") return answerQuestion(messageId, { none: true });
  if (kind === "write") {
    const message = globalThis.game?.messages?.get?.(messageId);
    const question = questionOf(message);
    const target = subjectOf(question);
    const tokenId = globalThis.fromUuidSync?.(question?.target)?.id ?? target?.getActiveTokens?.()[0]?.id ?? "";
    const opened = globalThis.game?.arcHud?.hud?.openIntelLie?.({ tokenId, fact: question?.fact, draft: questionDraft(question), question: messageId });
    if (!opened) globalThis.ui?.notifications?.info?.(L("ARCHUD.ActionHud.DnD.Question.NoHud"));
    return Boolean(opened);
  }
  return false;
}

export function registerRecallAsk() {
  const hooks = globalThis.Hooks;
  hooks.on("createChatMessage", message => { void promptAsk(message).catch(error => console.error(`${MODULE_ID} | Study question failed`, error)); });
  hooks.on("renderChatMessageHTML", wireButtons);
  const refresh = message => { if (questionOf(message) && globalThis.game?.user?.isGM) globalThis.game?.arcHud?.refresh?.(["rail", "main"]); };
  hooks.on("createChatMessage", refresh);
  hooks.on("updateChatMessage", refresh);
  hooks.once("ready", () => globalThis.game?.socket?.on?.(SOCKET, hearAsk));
}
