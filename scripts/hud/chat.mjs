/**
 * The HUD's chat: Foundry's messages as condensed two-line entries, opened in place, with Foundry's own card one click
 * away. Attacks and saves show their result when dnd5e lets the player see it, and damage rolls show their total and
 * types.
 */
import { MODULE_ID, number } from "./constants.mjs";
import { questionText } from "./recall-ask.mjs";
import { abilityLabel, damageLabel, list, playersCanSeeName, visibleName } from "./dnd5e.mjs";
import { rollOutcome } from "./fly-text.mjs";

export const CHAT_MIN_HEIGHT = 182;
const CHAT_MAX_HEIGHT = 760;
const CHAT_DEFAULT_SET = 430;
const CHAT_LIMIT = 60;
const SETTING = "actionHudChat";

const L = key => globalThis.game?.i18n?.localize?.(key) ?? key;
const F = (key, data) => globalThis.game?.i18n?.format?.(key, data) ?? key;

/* ---------- height ---------- */

export function chatMaxHeight(scale = 1) {
  const viewport = (globalThis.window?.innerHeight ?? 1080) / Math.max(1, number(scale, 1));
  return Math.max(CHAT_MIN_HEIGHT, Math.min(CHAT_MAX_HEIGHT, Math.round(viewport - 260)));
}

export function getChatLayout(scale = 1) {
  let stored = null;
  try { stored = globalThis.game.settings.get(MODULE_ID, SETTING); } catch { stored = null; }
  const max = chatMaxHeight(scale);
  const clamp = value => Math.round(Math.min(max, Math.max(CHAT_MIN_HEIGHT, number(value, CHAT_MIN_HEIGHT))));
  const height = clamp(stored?.height);
  return { height, set: clamp(stored?.set ?? CHAT_DEFAULT_SET), max, up: height > CHAT_MIN_HEIGHT };
}

export async function setChatLayout(changes, scale = 1) {
  const next = { ...getChatLayout(scale), ...changes };
  try { await globalThis.game.settings.set(MODULE_ID, SETTING, { height: next.height, set: next.set }); } catch { /* setting unavailable */ }
  return getChatLayout(scale);
}

export function nextChatSnap({ height, set, max }) {
  const snaps = [CHAT_MIN_HEIGHT, set, max].filter((value, index, list) => list.indexOf(value) === index);
  const index = snaps.findIndex(value => Math.abs(value - height) < 6);
  return snaps[(index + 1) % snaps.length];
}

/* ---------- who sees what you send ---------- */

const MODE_ICONS = Object.freeze({ public: "fa-solid fa-globe", gm: "fa-solid fa-user-shield", blind: "fa-solid fa-eye-slash", self: "fa-solid fa-user" });

function messageModes() {
  const modes = globalThis.CONFIG?.ChatMessage?.modes;
  return modes && Object.keys(modes).length ? modes : { public: { label: "public" } };
}

export function messageModesContext() {
  const modes = messageModes();
  let current = "";
  try { current = globalThis.game.settings.get("core", "messageMode"); } catch { current = ""; }
  const active = Object.hasOwn(modes, current) ? current : Object.keys(modes)[0];
  return Object.entries(modes).map(([key, mode]) => ({ key, label: mode?.label ? L(mode.label) : key, icon: mode?.icon || MODE_ICONS[key] || "fa-solid fa-eye", active: key === active }));
}

export async function setMessageMode(key) {
  if (!Object.hasOwn(messageModes(), key)) return;
  try { await globalThis.game.settings.set("core", "messageMode", key); } catch (error) { console.warn(`${MODULE_ID} | Could not change the message mode`, error); }
}

export function chatLogTools() {
  const messages = globalThis.game?.messages;
  return { canExport: typeof messages?.export === "function", canClear: Boolean(globalThis.game?.user?.isGM) && typeof messages?.flush === "function" };
}

export function exportChatLog() { globalThis.game?.messages?.export?.(); }
export function clearChatLog() { if (globalThis.game?.user?.isGM) return globalThis.game?.messages?.flush?.(); }

/* ---------- entries ---------- */

const textCache = new Map();

function htmlText(html, key = "") {
  if (key && textCache.has(key)) return textCache.get(key);
  let text = "";
  try {
    const parsed = new DOMParser().parseFromString(String(html ?? ""), "text/html");
    text = (parsed.body?.textContent ?? "").replace(/\s+/g, " ").trim();
  } catch { text = String(html ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(); }
  if (key) {
    if (textCache.size > 400) textCache.delete(textCache.keys().next().value);
    textCache.set(key, text);
  }
  return text;
}

/** The card's heading: what was used or rolled, without the "Attack Roll" and "Damage" dnd5e adds to it. */
function cardTitle(message) {
  const item = String(message.getAssociatedItem?.()?.name ?? message.system?.item?.name ?? "");
  const flavor = htmlText(message.flavor);
  const text = item || flavor || String(message.title ?? "");
  return text.length > 60 ? `${text.slice(0, 57)}…` : text;
}

function ago(timestamp) {
  const seconds = Math.max(0, (Date.now() - number(timestamp, Date.now())) / 1000);
  if (seconds < 60) return L("ARCHUD.ActionHud.Chat.Now");
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return F("ARCHUD.ActionHud.Chat.Minutes", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return F("ARCHUD.ActionHud.Chat.Hours", { count: hours });
  return F("ARCHUD.ActionHud.Chat.Days", { count: Math.floor(hours / 24) });
}

const OUTCOME_TONE = Object.freeze({ criticalSuccess: "hit", success: "hit", failure: "miss", criticalFailure: "miss" });
const TYPE_LOOK = Object.freeze({
  attack: { icon: "fa-solid fa-hand-fist", tone: "combat" },
  damage: { icon: "fa-solid fa-burst", tone: "combat" },
  healing: { icon: "fa-solid fa-heart", tone: "basic" },
  save: { icon: "fa-solid fa-shield-heart", tone: "basic" },
  check: { icon: "fa-solid fa-dice-d20", tone: "skill" },
  usage: { icon: "fa-solid fa-scroll", tone: "basic" },
  item: { icon: "fa-solid fa-scroll", tone: "basic" },
  rest: { icon: "fa-solid fa-campground", tone: "basic" },
  recharge: { icon: "fa-solid fa-rotate", tone: "basic" },
  turn: { icon: "fa-solid fa-hourglass-half", tone: "dim" }
});

/** Whether the world lets this user see if a roll succeeded: dnd5e's Attack Roll Visibility and Challenge Visibility. */
export function resultsVisible(message) {
  if (globalThis.game?.user?.isGM) return true;
  const settings = globalThis.dnd5e?.settings ?? {};
  if (message?.type === "attack") return (settings.attackRollVisibility ?? "hideAC") !== "none";
  if (typeof message?.shouldDisplayChallenge === "boolean") return message.shouldDisplayChallenge;
  return (settings.challengeVisibility ?? "player") !== "none";
}

function dnd5eEntry(message, base) {
  const look = TYPE_LOOK[message.type] ?? { icon: "fa-solid fa-dice-d20", tone: "basic" };
  const rolls = list(message.rolls);
  const roll = rolls[0] ?? null;
  const damage = ["damage", "healing"].includes(message.type);
  const total = damage ? rolls.reduce((sum, entry) => sum + Math.max(0, number(entry.total)), 0) : roll?.total;
  const degree = roll && resultsVisible(message) ? rollOutcome(message) : null;
  const outcome = degree ? { label: L(message.type === "attack" ? `ARCHUD.ActionHud.DnD.Outcome.${{ criticalSuccess: "critHit", success: "hit", failure: "miss", criticalFailure: "critMiss" }[degree]}` : `ARCHUD.ActionHud.DnD.Outcome.${degree}`), tone: OUTCOME_TONE[degree] ?? "wait" } : null;
  const targets = list(message.system?.targets).map(target => {
    const token = target.token ? globalThis.fromUuidSync?.(target.token, { strict: false }) ?? null : null;
    return token && !playersCanSeeName(token) && !globalThis.game?.user?.isGM ? "" : String(target.name ?? "");
  }).filter(Boolean);
  const types = damage ? [...new Set(rolls.map(entry => entry.options?.type).filter(Boolean))].map(damageLabel) : [];
  const details = rolls.map(entry => ({ label: damage ? damageLabel(entry.options?.type) : L(message.type === "attack" ? "ARCHUD.ActionHud.Chat.Attack" : "ARCHUD.ActionHud.Chat.Roll"), text: `${entry.formula} = ${entry.total}`, note: outcome?.label ?? "" }));
  if (targets.length) details.push({ label: L("ARCHUD.ActionHud.Chat.Target"), text: targets.join(", "), note: "" });
  const dc = Number(roll?.options?.target);
  if (message.type !== "attack" && Number.isFinite(dc) && dc > 0 && resultsVisible(message)) details.push({ label: "DC", text: String(dc), note: "" });
  const about = message.type === "save" && message.system?.ability ? abilityLabel(message.system.ability) : "";
  const text = targets.length ? F("ARCHUD.ActionHud.Chat.Toward", { names: targets.join(", ") }) : roll ? about : htmlText(message.content);
  return {
    ...base, kind: roll ? "card" : "note", icon: look.icon, tone: look.tone,
    head: [base.alias, cardTitle(message)].filter(Boolean).join(" · "),
    outcome, total: roll && !damage ? String(total) : "",
    text: text.length > 120 ? `${text.slice(0, 117)}…` : text,
    result: roll ? { value: String(total), label: damage ? (types.length === 1 ? types[0] : L("ARCHUD.ActionHud.Chat.Damage")) : L("ARCHUD.ActionHud.Chat.Roll") } : null,
    details, expandable: true
  };
}

function rollEntry(message, base) {
  const roll = message.rolls?.[0];
  const flavor = htmlText(message.flavor);
  return {
    ...base, kind: "card", icon: "fa-solid fa-dice-d20", tone: "basic",
    head: [base.alias, flavor || roll?.formula].filter(Boolean).join(" · "),
    outcome: null, total: "", text: roll?.formula ?? "",
    result: roll ? { value: String(roll.total), label: L("ARCHUD.ActionHud.Chat.Roll") } : null,
    details: (message.rolls ?? []).map(entry => ({ label: L("ARCHUD.ActionHud.Chat.Roll"), text: `${entry.formula} = ${entry.total}`, note: "" })),
    expandable: true
  };
}

/** Who a message is from, by the name this user may see: a hidden NPC's message reads "Unknown Creature". */
function speakerName(message) {
  const alias = String(message.alias ?? message.speaker?.alias ?? message.author?.name ?? "");
  const speaker = message.speaker ?? {};
  const token = speaker.token ? globalThis.game?.scenes?.get?.(speaker.scene)?.tokens?.get?.(speaker.token) ?? null : null;
  return token ? visibleName(token, alias) : alias;
}

export function chatEntry(message) {
  if (!message || message.visible === false) return null;
  const alias = speakerName(message);
  const author = String(message.author?.name ?? "");
  const whisper = Array.isArray(message.whisper) ? message.whisper.length > 0 : Boolean(message.whisper?.size);
  const base = { id: message.id, alias, time: ago(message.timestamp), whisper, open: false };
  if (message.isContentVisible === false) {
    return { ...base, kind: "card", icon: "fa-solid fa-eye-slash", tone: "dim", head: alias, outcome: null, total: "", text: L("ARCHUD.ActionHud.Chat.Hidden"), result: null, details: [], expandable: false };
  }
  // A question a player asked on a critical failure: its answers, while it waits (the GMs only see it).
  const question = message.flags?.[MODULE_ID]?.question;
  if (question) {
    const answers = question.status === "open" && globalThis.game?.user?.isGM ? ["make", "write", "none"].map(kind => ({ kind, label: L(`ARCHUD.ActionHud.DnD.Question.${kind}`) })) : null;
    return { ...base, kind: "card", icon: "fa-solid fa-circle-question", tone: "dim", head: alias, outcome: null, total: "", text: questionText(question, question.status === "open" ? null : question.answer ?? ""), result: null, details: [], expandable: false, ask: answers };
  }
  if (message.type && message.type !== "base" && (TYPE_LOOK[message.type] || message.rolls?.length)) return dnd5eEntry(message, base);
  if (message.isRoll) return rollEntry(message, base);
  const styles = globalThis.CONST?.CHAT_MESSAGE_STYLES ?? {};
  const style = message.style;
  const inCharacter = style === styles.IC;
  const emote = style === styles.EMOTE;
  const speaking = inCharacter || emote || style === styles.OOC;
  const text = htmlText(message.content, `${message.id}:${message._stats?.modifiedTime ?? ""}`);
  if (speaking) {
    return { ...base, kind: "say", icon: emote ? "fa-solid fa-masks-theater" : "fa-solid fa-comment", tone: "say",
      head: inCharacter && author && author !== alias ? F("ARCHUD.ActionHud.Chat.As", { user: author, alias }) : alias,
      quote: inCharacter, emote, text, expandable: false };
  }
  return { ...base, kind: "note", icon: "fa-solid fa-message", tone: "dim", head: alias, outcome: null, total: "", text: text.length > 140 ? `${text.slice(0, 137)}…` : text, result: null, details: [], expandable: true };
}

export function chatContext(state) {
  const messages = Array.from(globalThis.game?.messages?.contents ?? globalThis.game?.messages ?? []);
  const entries = [];
  for (let index = messages.length - 1; index >= 0 && entries.length < CHAT_LIMIT; index--) {
    const entry = chatEntry(messages[index]);
    if (entry) entries.unshift(entry);
  }
  for (const entry of entries) entry.open = entry.expandable && entry.id === state.chatOpenId;
  return { entries, layout: getChatLayout(state.scale), draft: state.chatDraft ?? "" };
}

export function chatTicker(state) {
  if (!state.unread) return null;
  const messages = Array.from(globalThis.game?.messages?.contents ?? globalThis.game?.messages ?? []);
  for (let index = messages.length - 1; index >= 0; index--) {
    if (messages[index]?.isAuthor) continue;
    const entry = chatEntry(messages[index]);
    if (!entry) continue;
    const text = entry.kind === "card" ? [entry.outcome?.label, entry.total, entry.text].filter(Boolean).join(" ") || entry.result?.value || "" : entry.text;
    return { head: entry.head, text, icon: entry.icon };
  }
  return null;
}

export function openFullCard(messageId) {
  const message = globalThis.game?.messages?.get?.(messageId);
  if (!message) return;
  const Popout = globalThis.CONFIG?.ChatMessage?.popoutClass ?? globalThis.foundry?.applications?.sidebar?.apps?.ChatPopout;
  try {
    new Popout({ message }).render({ force: true });
  } catch (error) {
    console.warn(`${MODULE_ID} | Could not open the full chat card`, error);
    globalThis.ui?.sidebar?.changeTab?.("chat", "primary");
  }
}
