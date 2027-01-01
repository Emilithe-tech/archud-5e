/**
 * Saving throws asked of players (world setting `promptSaves`). When something with a save is used, the window that used
 * it notes the save on its chat card (flags.archud-5e.save): the abilities, the DC and the creatures it was used on. The
 * players of those creatures read it back from chat and get a panel with a button for each save, so it waits across
 * reloads and goes when the card does. A card a player can't see reaches them over the module socket instead, without
 * what was used.
 *
 * One click rolls, linked to the card, so the one who used it sees the result too. The row then shows it and leaves. The
 * panel is its own, whether or not the HUD is open.
 */
import { MODULE_ID, number, setting } from "./constants.mjs";
import { resultsVisible } from "./chat.mjs";
import { abilityLabel, list, resolved } from "./dnd5e.mjs";
import { afterDice } from "./fly-text.mjs";
import { bestSave, regionTokens, rollTargetSave, saveBonus, saveLabel, saveOf, saveRolls } from "./outcomes.mjs";
import { applyCurrentTheme } from "./themes.mjs";

/** How long a save waits for its player, and how long its result stays. */
export const WAITS = 10 * 60_000;
export const SHOWS = 8_000;

const FLAG = "save";
const SOCKET = `module.${MODULE_ID}`;
const KEPT = `${MODULE_ID}.dismissedSaves`;
const P = key => `ARCHUD.ActionHud.DnD.${key}`;
const ID = "archud-saves";
const L = key => globalThis.game?.i18n?.localize?.(key) ?? key;
const F = (key, data) => globalThis.game?.i18n?.format?.(key, data) ?? key;
const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]);
const now = () => Number(globalThis.game?.time?.serverTime) || Date.now();
const asking = () => setting("promptSaves", false) === true;
const messageList = () => globalThis.game?.messages?.contents ?? [...(globalThis.game?.messages ?? [])];

function resolve(uuid) {
  try { return uuid ? globalThis.fromUuidSync?.(uuid, { strict: false }) ?? null : null; } catch { return null; }
}

/* ---------- the window that used it ---------- */

/**
 * The save as the card keeps it, or null with the setting off. `tokens` are the creatures that have to make it; `name`
 * is what asks for it, for a card without an item (Grapple, Shove).
 */
export function saveNote({ abilities, dc, bonus = "", name = "" }, tokens) {
  const targets = [...new Set(list(tokens).map(token => (token?.document ?? token)?.uuid).filter(Boolean))];
  if (!asking() || !abilities?.length || !targets.length) return null;
  return { abilities: [...abilities], dc: number(dc), targets, ...(bonus ? { bonus } : {}), ...(name ? { name } : {}) };
}

/** Note an activity's save on the card of its use: the creatures in the area it placed, else the user's targets. */
export async function noteSave(activity, { message = null, templates = [] } = {}) {
  if (!asking() || !message?.id || typeof message.setFlag !== "function" || message.flags?.[MODULE_ID]?.[FLAG]) return null;
  const does = resolved(activity);
  const save = saveOf(does);
  if (!save) return null;
  const regions = list(templates).map(region => region?.id).filter(Boolean);
  const tokens = regions.length ? regionTokens(regions) : [...(globalThis.game?.user?.targets ?? [])];
  const note = saveNote({ ...save, bonus: saveBonus(does) }, tokens);
  if (!note) return null;
  await message.setFlag(MODULE_ID, FLAG, note);
  return note;
}

const seenBy = (message, user) => {
  const whisper = list(message.whisper);
  return !whisper.length || whisper.includes(user.id) || message.author?.id === user.id;
};

/** Send a noted save to the players it asks who can't see its card. */
export function sendUnseen(message, { users = globalThis.game?.users } = {}) {
  const { name, ...note } = message?.flags?.[MODULE_ID]?.[FLAG] ?? {};
  if (!note.targets?.length || !message.isAuthor || !list(message.whisper).length) return [];
  const asked = new Set(note.targets.flatMap(uuid => askedUsers(resolve(uuid)?.actor, { users })));
  const unseen = [...asked].filter(user => !seenBy(message, user)).map(user => user.id);
  if (unseen.length) globalThis.game?.socket?.emit?.(SOCKET, { type: "askSaves", users: unseen, id: message.id, at: number(message.timestamp, now()), note });
  return unseen;
}

/** Its card is gone, or its use was undone: the players it was sent to drop it too. */
const withdraw = message => {
  if (message?.isAuthor && list(message.whisper).length) globalThis.game?.socket?.emit?.(SOCKET, { type: "askSavesGone", id: message.id });
};

/* ---------- the players asked ---------- */

/** Who rolls a creature's save: the players here whose character it is, else the players here who own it. Never a GM. */
export function askedUsers(actor, { users = globalThis.game?.users } = {}) {
  if (!actor) return [];
  const players = list(users).filter(user => user?.active && !user.isGM);
  const theirs = players.filter(user => user.character && (user.character.uuid ?? user.character.id) === (actor.uuid ?? actor.id));
  return theirs.length ? theirs : players.filter(user => actor.testUserPermission?.(user, "OWNER"));
}

/**
 * The saves asked of this user that haven't been rolled, and the rolls that answered the others. Each has a key (the
 * card and the creature), the card's id and time, and its `answer` once there is one. `sent` are the ones that came over
 * the socket, by card id.
 */
export function askedSaves({ user = globalThis.game?.user, users = globalThis.game?.users, messages = messageList(), sent = new Map(), at = now() } = {}) {
  if (!user || user.isGM || !asking()) return [];
  const asks = [];
  for (const [index, message] of messages.entries()) {
    const note = message?.flags?.[MODULE_ID]?.[FLAG];
    if (!note || at - number(message.timestamp) > WAITS) continue;
    const seen = message.visible !== false;
    asks.push({ id: message.id, at: number(message.timestamp), note, seen, message, after: messages.slice(index + 1) });
  }
  for (const [id, entry] of sent) if (!asks.some(ask => ask.id === id) && at - entry.at <= WAITS) asks.push({ id, at: entry.at, note: entry.note, seen: false, message: null, after: messages.filter(message => number(message.timestamp) >= entry.at) });

  const out = new Map();
  for (const ask of asks.sort((a, b) => a.at - b.at)) {
    for (const uuid of list(ask.note.targets)) {
      const token = resolve(uuid);
      const actor = token?.actor;
      const key = `${ask.id}:${actor?.uuid ?? ""}`;
      if (!actor || out.has(key) || !askedUsers(actor, { users }).some(entry => entry.id === user.id)) continue;
      const { abilities, dc, bonus = "" } = ask.note;
      const answer = saveRolls(ask.id, [token], { dc, since: ask.at, abilities, messages: ask.after }).get(token.id) ?? null;
      out.set(key, { key, id: ask.id, at: ask.at, token, actor, abilities, dc, bonus, note: ask.note, seen: ask.seen, message: ask.message, answer });
    }
  }
  return [...out.values()];
}

/** Whether this user may see an asked save's DC: dnd5e's Challenge Visibility, as on the card's own save button. */
function dcVisible(ask) {
  if (ask.message && typeof ask.message.shouldDisplayChallenge === "boolean") return ask.message.shouldDisplayChallenge;
  return (globalThis.dnd5e?.settings?.challengeVisibility ?? "player") === "all";
}

/** What was used, by the name on its card; nothing when the player can't see the card. */
const usedName = ask => (ask.seen ? String(ask.message?.getAssociatedItem?.()?.name ?? ask.message?.system?.item?.name ?? ask.note.name ?? "") : "");

/** Whether this user may see how a save went. */
const resultVisible = message => message?.isContentVisible !== false && !message?.blind && resultsVisible(message);

/** A row of the panel: the creature, what it saves against, and the button or, once rolled, the result. */
export function promptRow(ask, { busy = false, result = false } = {}) {
  const name = usedName(ask);
  const dc = dcVisible(ask) && ask.dc ? ask.dc : 0;
  return {
    key: ask.key, name: ask.token.name || ask.actor.name || "", img: ask.actor.img || ask.token.texture?.src || "",
    against: name && dc ? F(P("SaveAgainst"), { name, dc }) : name || (dc ? F(P("DC"), { dc }) : ""),
    roll: F(P("RollSave"), { save: abilityLabel(bestSave(ask.actor, ask.abilities)) }), busy, degree: result ? ask.answer?.degree ?? "" : ""
  };
}

function rowMarkup(row) {
  const act = row.degree ? `<b class="sv-deg ${row.degree}">${escape(saveLabel(row.degree))}</b>`
    : `<button type="button" class="sv-roll" data-save-roll="${escape(row.key)}"${row.busy ? " disabled" : ""}><i class="fa-solid fa-dice-d20"></i>${escape(row.roll)}</button>`;
  return `<div class="sv-row"><img src="${escape(row.img)}" alt=""><span class="sv-who"><strong>${escape(row.name)}</strong>${row.against ? `<small>${escape(row.against)}</small>` : ""}</span>${act}`
    + `<button type="button" class="sv-x" data-save-close="${escape(row.key)}" aria-label="${escape(L(P("DismissSave")))}"><i class="fa-solid fa-xmark"></i></button></div>`;
}

/* ---------- the panel ---------- */

const readDismissed = () => { try { return new Set(JSON.parse(globalThis.sessionStorage?.getItem(KEPT) ?? "[]")); } catch { return new Set(); } };
const keepDismissed = keys => { try { globalThis.sessionStorage?.setItem(KEPT, JSON.stringify([...keys].slice(-100))); } catch { /* storage unavailable */ } };

/** This player's prompts: what came over the socket, which rows were dismissed or show their result, and the panel. */
export const prompts = {
  sent: new Map(),       // card id -> { at, note }, from the socket
  dismissed: new Set(),
  shown: new Set(),      // rows that have been on screen here
  rolling: new Set(),
  landing: new Set(),    // rolled, and the dice are still on the table
  until: new Map(),      // key -> when its result goes
  timer: 0,
  pending: 0,

  /**
   * The rows to show now, and when to look again. An answered save shows its result for a while if it was on screen here
   * and this player may see it; the rest are left out.
   */
  read(at = now()) {
    const rows = [];
    let next = Infinity, actor = null;
    for (const ask of askedSaves({ sent: this.sent, at })) {
      const { key, answer } = ask;
      if (this.dismissed.has(key)) continue;
      if (!answer) {
        this.until.delete(key);
        this.landing.delete(key);
        next = Math.min(next, ask.at + WAITS);
      } else if (!this.until.has(key)) {
        if (!this.shown.has(key)) continue;
        if (!this.landing.has(key)) {
          this.landing.add(key);
          void afterDice(answer.message).then(() => { this.landing.delete(key); this.until.set(key, resultVisible(answer.message) ? now() + SHOWS : 0); this.refresh(); });
        }
      } else if (this.until.get(key) <= at) continue;
      else next = Math.min(next, this.until.get(key));
      this.shown.add(key);
      actor ??= ask.actor;
      rows.push(promptRow(ask, { busy: this.rolling.has(key) || this.landing.has(key), result: this.until.has(key) }));
    }
    return { rows, next, actor };
  },

  /** Read chat again and show, redraw or remove the panel. */
  sync(doc = globalThis.document) {
    const at = now();
    // a player who turned ArcHUD off rolls from their sheet
    const { rows, next, actor } = setting("enabled", true) === false ? { rows: [], next: Infinity, actor: null } : this.read(at);
    clearTimeout(this.timer);
    if (Number.isFinite(next)) this.timer = setTimeout(() => this.refresh(), Math.max(50, next - at + 20));
    let element = doc?.getElementById?.(ID);
    if (!rows.length) { element?.remove(); return rows; }
    if (!element) {
      element = doc.createElement("aside");
      element.id = ID;
      element.setAttribute("aria-live", "polite");
      element.addEventListener("click", event => { this.click(event); });
      doc.body.append(element);
    }
    applyCurrentTheme(element, actor);
    const markup = rows.map(rowMarkup).join("");
    if (element.dataset.rows !== markup) { element.dataset.rows = markup; element.innerHTML = markup; }
    return rows;
  },

  refresh() {
    clearTimeout(this.pending);
    this.pending = setTimeout(() => this.sync(), 30);
  },

  click(event) {
    const close = event.target?.closest?.("[data-save-close]")?.dataset.saveClose;
    if (close) return this.dismiss(close);
    const key = event.target?.closest?.("[data-save-roll]")?.dataset.saveRoll;
    return key ? this.roll(key, event) : null;
  },

  /** Roll the save: its best ability of the ones asked for. Alt rolls with advantage, Ctrl with disadvantage. */
  async roll(key, event = null) {
    const ask = askedSaves({ sent: this.sent }).find(entry => entry.key === key);
    if (!ask || ask.answer || this.rolling.has(key)) return null;
    this.rolling.add(key);
    this.sync();
    try {
      const config = { ...(event?.altKey ? { advantage: true } : {}), ...(event?.ctrlKey || event?.metaKey ? { disadvantage: true } : {}) };
      return await rollTargetSave(ask.token, bestSave(ask.actor, ask.abilities), ask.dc, { usageId: ask.id, bonus: ask.bonus, config });
    } finally {
      this.rolling.delete(key);
      this.refresh();
    }
  },

  dismiss(key) {
    this.dismissed.add(key);
    keepDismissed(this.dismissed);
    return this.sync();
  },

  /** A save whose card this player can't see, from the window that used it; or that save taken back. */
  hear(data, { user = globalThis.game?.user } = {}) {
    if (data?.type === "askSavesGone") { if (this.sent.delete(data.id)) this.refresh(); return; }
    if (data?.type !== "askSaves" || !user || !list(data.users).includes(user.id) || !data.id || !list(data.note?.targets).length) return;
    this.sent.set(String(data.id), { at: number(data.at, now()), note: { abilities: list(data.note.abilities), dc: number(data.note.dc), targets: list(data.note.targets), bonus: String(data.note.bonus ?? "") } });
    this.refresh();
  }
};

/** At init: who used what, and what the panel follows. */
export function registerSavePrompt() {
  const hooks = globalThis.Hooks;
  const noted = (message, changes = message) => {
    if (!changes?.flags?.[MODULE_ID]) return;
    if (message.flags?.[MODULE_ID]?.[FLAG]) sendUnseen(message); else withdraw(message);
  };
  hooks.on("dnd5e.postUseActivity", (activity, usage, results) => { noteSave(activity, results ?? {}).catch(error => console.error(`${MODULE_ID} | Couldn't ask for ${activity?.item?.name}'s saves`, error)); });
  hooks.on("createChatMessage", message => { noted(message); prompts.refresh(); });
  hooks.on("updateChatMessage", (message, changes) => { noted(message, changes); prompts.refresh(); });
  hooks.on("deleteChatMessage", message => { withdraw(message); prompts.refresh(); });
  for (const hook of ["canvasReady", "updateUser", "userConnected", "deleteToken"]) hooks.on(hook, () => prompts.refresh());
  hooks.on("clientSettingChanged", key => { if (String(key ?? "").startsWith(`${MODULE_ID}.`)) prompts.refresh(); });
  hooks.on("updateSetting", document => { if (String(document?.key ?? "").startsWith(`${MODULE_ID}.`)) prompts.refresh(); });
  hooks.once("ready", () => {
    prompts.dismissed = readDismissed();
    globalThis.game?.socket?.on?.(SOCKET, data => prompts.hear(data));
    prompts.refresh();
  });
}
