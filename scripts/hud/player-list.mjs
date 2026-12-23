/**
 * ArcHUD's player list, shown while the combat HUD or the exploration bar covers the bottom left of the screen, in place
 * of Foundry's own (#players, hidden by the body class arc-players-own). It sits just above the portrait and is as wide
 * as it, in the HUD's theme. The header holds the arrow that shows everyone and, on its right, minimize and restore for
 * the players (the playerListHidden client setting). Each user takes two lines: the user's name, then their character's
 * name with their ping. Your own ping and FPS are on the bottom row. Right-clicking a user opens Foundry's own user menu
 * (built by Foundry's player list, with what other modules add to it). Every client sends its own ping to the others
 * over the module socket. The Display page's settings choose what it shows (performanceStats, playerList).
 */
import { MODULE_ID, setting } from "./constants.mjs";

export const PERFORMANCE_STATS = ["both", "fps", "ping", "off"];
export const PLAYER_LISTS = ["off", "active", "all"];
const GAP = 8;
const ID = "archud-players";
const SOCKET = `module.${MODULE_ID}`;
const PING_EVERY = 30000;
const PING_STALE = 95000;
const TICK = 500;

const L = (key, fallback) => {
  const text = globalThis.game?.i18n?.localize?.(key);
  return text && text !== key ? text : fallback;
};

const visible = rect => Boolean(rect && rect.width > 0 && rect.height > 0);
const showsPing = perf => perf === "both" || perf === "ping";
const showsFps = perf => perf === "both" || perf === "fps";

const topOf = (doc, selector) => {
  const rect = doc?.querySelector?.(selector)?.getBoundingClientRect?.();
  return visible(rect) ? rect.top : null;
};

/**
 * The highest point of what ArcHUD shows at the bottom left, in px from the top of the window: the hero portrait and
 * its column, or the exploration card and bar. The composer opening in the middle doesn't move it. With no portrait
 * (the HUD minimized), the bar itself.
 */
export function coverTop(doc = globalThis.document) {
  const tops = ["#archud .ah-hero .ah-art", "#archud .ah-hero", "#archud-explore .ex-card", "#archud-explore .ex-zone"]
    .map(selector => topOf(doc, selector)).filter(top => top !== null);
  if (tops.length) return Math.min(...tops);
  return topOf(doc, "#archud");
}

/**
 * What the list lines up with: the hero portrait, or the exploration bar's card; with neither showing (the HUD
 * minimized), where the portrait would be. `width` is the unscaled width, `scale` what the HUD or the bar is scaled by.
 */
export function anchorBox(doc = globalThis.document) {
  for (const [selector, root] of [["#archud .ah-hero .ah-art", "#archud"], ["#archud-explore .ex-card", "#archud-explore"]]) {
    const element = doc?.querySelector?.(selector);
    const rect = element?.getBoundingClientRect?.();
    if (!visible(rect)) continue;
    const width = element.offsetWidth || rect.width;
    return { left: rect.left, width, scale: rect.width / width, root: doc.querySelector?.(root) ?? null };
  }
  for (const [selector, property] of [["#archud", "--ah-scale"], ["#archud-explore", "--ex-scale"]]) {
    const element = doc?.querySelector?.(selector);
    const rect = element?.getBoundingClientRect?.();
    if (!visible(rect)) continue;
    const scale = Number.parseFloat(element.style?.getPropertyValue?.(property)) || 1;
    return { left: rect.left + 10 * scale, width: 168, scale, root: element };
  }
  return null;
}

/** The list's place on screen: left edge on the anchor's, bottom edge GAP px above `top`. */
export function placement(anchor, top, windowHeight) {
  return {
    left: Math.round(anchor.left),
    bottom: Math.max(0, Math.round(windowHeight - top + GAP)),
    width: Math.round(anchor.width),
    scale: Math.round(anchor.scale * 1000) / 1000
  };
}

/** Foundry's ratings for the player list: latency up to 250 ms is good, up to 1000 ms fair, more is poor. */
export function pingRating(ms) {
  if (!Number.isFinite(ms) || ms <= 250) return "";
  return ms <= 1000 ? "fair" : "poor";
}

/** Below half the framerate the canvas aims for is poor, below 80% fair. */
export function fpsRating(fps, max) {
  if (!Number.isFinite(fps)) return "";
  const ratio = fps / (Number(max) > 0 ? Number(max) : 60);
  return ratio < 0.5 ? "poor" : ratio < 0.8 ? "fair" : "";
}

/** The canvas's framerate over its last frames, as Foundry's list shows it, or null without a canvas. */
export function currentFps(canvas = globalThis.canvas) {
  const values = canvas?.fps?.values;
  if (!canvas?.ready || !values?.length) return null;
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
}

/** The second line: the user's character, else their role when they're a GM. */
export function secondLine(user) {
  const character = user?.character?.name;
  if (character) return String(character);
  const role = Number(user?.role) || 0;
  if (role >= 4) return L("ARCHUD.Players.Gamemaster", "Game Master");
  if (role === 3) return L("ARCHUD.Players.Assistant", "Assistant GM");
  return "";
}

/** What the list takes from the HUD's theme: its style and panel, and the colours a theme of its own sets. */
const THEME_CLASSES = ["ah-tinted", "ah-panel-plain", "ah-panel-dark"];
const THEME_VARS = ["--pf-red", "--pf-blue", "--pf-gold", "--pf-gold-edge", "--arc-main"];
export function mirrorTheme(element, root) {
  if (!element?.classList || !root?.classList) return;
  element.classList.toggle("pl-dark", !root.classList.contains("ah-sheet"));
  for (const name of THEME_CLASSES) element.classList.toggle(name, root.classList.contains(name));
  for (const property of THEME_VARS) {
    const value = root.style?.getPropertyValue?.(property);
    if (value) element.style.setProperty(property, value);
    else element.style.removeProperty?.(property);
  }
}

function pingView(heard, now) {
  const ms = heard && now - heard.at <= PING_STALE ? Number(heard.ms) : NaN;
  return Number.isFinite(ms) ? { text: `${Math.round(ms)}ms`, rate: pingRating(ms) } : { text: "—", rate: "" };
}

const COLOR = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%deg]+\))$/i;
const colorOf = user => {
  const value = String(user?.color?.css ?? user?.color ?? "").trim();
  return COLOR.test(value) ? value : "#8a7a6a";
};

/**
 * What the list shows, from the users and the settings. `mode` is playerList, `perf` performanceStats, `open` the arrow;
 * `pings` maps user ids to { ms, at } as other clients sent them; `ownPing` is this client's latency.
 */
export function listModel({ users = [], selfId = null, mode = "active", perf = "both", open = false, hidden = false, pings = new Map(), ownPing = null, now = Date.now() } = {}) {
  const everyone = open || mode === "all";
  const shown = hidden ? [] : users.filter(user => everyone || (mode === "active" && user.active));
  // as Foundry lists them: those offline above those online
  shown.sort((a, b) => (Number(Boolean(a.active)) - Number(Boolean(b.active)))
    || ((Number(b.role) || 0) - (Number(a.role) || 0))
    || String(a.name ?? "").localeCompare(String(b.name ?? "")));
  const rows = shown.map(user => {
    const self = user.id === selfId;
    const online = Boolean(user.active);
    // your own ping is on the bottom row
    const ping = online && !self && showsPing(perf) ? pingView(pings.get(user.id), now) : null;
    return { id: user.id, name: String(user.name ?? ""), char: secondLine(user), color: colorOf(user), self, online, ping };
  });
  const arrow = mode !== "all";
  const fps = showsFps(perf);
  const ping = showsPing(perf) ? pingView({ ms: ownPing, at: now }, now) : null;
  // minimize while there are players to hide; restore once they're hidden
  const tool = hidden ? "show" : rows.length ? "hide" : "";
  return { rows, arrow, open: open && !hidden, hidden, tool, fps, ping, foot: fps || Boolean(ping) };
}

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" };
const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ESCAPES[char]);

/** The list's inner markup: the header with the arrow, the users, and FPS (filled in by the ticker, `.pl-fps`). */
export function listMarkup(model) {
  const parts = [`<div class="pl-head${model.arrow ? "" : " bare"}">`];
  if (model.arrow) {
    const label = model.open ? L("ARCHUD.Players.Close", "Show fewer") : L("ARCHUD.Players.Open", "Show everyone");
    parts.push(`<button type="button" class="pl-arrow${model.open ? " open" : ""}" aria-label="${esc(label)}" data-tooltip="${esc(label)}" aria-expanded="${model.open}"><i class="fa-solid fa-chevron-up"></i></button>`);
  }
  parts.push(`<span>${esc(L("ARCHUD.Players.Title", "Players"))}</span>`);
  if (model.tool) {
    const hide = model.tool === "hide";
    const label = hide ? L("ARCHUD.Players.Hide", "Hide players") : L("ARCHUD.Players.Show", "Show players");
    parts.push(`<span class="pl-sp"></span><button type="button" class="pl-tool" aria-label="${esc(label)}" data-tooltip="${esc(label)}" aria-pressed="${!hide}"><i class="${hide ? "fa-solid fa-minus" : "fa-regular fa-square"}"></i></button>`);
  }
  parts.push("</div>");
  if (model.rows.length) {
    parts.push(`<div class="pl-list">`);
    for (const row of model.rows) {
      const ping = row.ping ? `<span class="pl-ping ${row.ping.rate}">${esc(row.ping.text)}</span>` : "";
      const second = row.char || ping ? `<span class="pl-line2"><span class="pl-char">${esc(row.char)}</span>${ping}</span>` : "";
      parts.push(`<div class="pl-row${row.self ? " self" : ""}${row.online ? "" : " off"}" data-user-id="${esc(row.id)}">`
        + `<span class="pl-dot" style="background: ${row.color}"></span>`
        + `<span class="pl-who"><span class="pl-name">${esc(row.name)}</span>${second}</span></div>`);
    }
    parts.push("</div>");
  }
  if (model.foot) {
    parts.push(`<div class="pl-foot">`);
    if (model.ping) parts.push(`<span class="pl-pair"><span class="pl-k">${esc(L("ARCHUD.Players.Ping", "Ping"))}</span><span class="pl-val ${model.ping.rate}">${esc(model.ping.text)}</span></span>`);
    if (model.fps) parts.push(`<span class="pl-pair"><span class="pl-k">${esc(L("ARCHUD.Players.Fps", "FPS"))}</span><span class="pl-val pl-fps">--</span></span>`);
    parts.push("</div>");
  }
  return parts.join("");
}

const state = { open: false, pings: new Map(), markup: "", timer: 0, pinger: 0 };

const users = () => {
  const collection = globalThis.game?.users;
  return collection ? [...(collection.contents ?? collection)] : [];
};
const ownLatency = () => Number(globalThis.game?.time?.averageLatency);

function modelNow() {
  return listModel({
    users: users(),
    selfId: globalThis.game?.user?.id ?? null,
    mode: String(setting("playerList", "active")),
    perf: String(setting("performanceStats", "both")),
    open: state.open,
    hidden: Boolean(setting("playerListHidden", false)),
    pings: state.pings,
    ownPing: ownLatency()
  });
}

function refreshFps(element) {
  const figure = element?.querySelector?.(".pl-fps");
  if (!figure) return;
  const fps = currentFps();
  const text = fps === null ? "--" : String(fps);
  if (figure.textContent !== text) figure.textContent = text;
  const rate = fpsRating(fps ?? NaN, globalThis.canvas?.app?.ticker?.maxFPS);
  for (const name of ["fair", "poor"]) figure.classList?.toggle?.(name, name === rate);
}

function renderList(element) {
  const markup = listMarkup(modelNow());
  if (markup !== state.markup || element.innerHTML === "") {
    element.innerHTML = markup;
    state.markup = markup;
  }
  refreshFps(element);
}

/**
 * Foundry's user menu on the list's rows: the player list's own entries (configure, view avatar, pull to scene, kick,
 * ban…) and its getUserContextOptions hook. The rows carry data-user-id as Foundry's do.
 */
export function attachUserMenu(element, players = globalThis.ui?.players) {
  if (!element || typeof players?._createContextMenu !== "function" || typeof players._getContextMenuOptions !== "function") return null;
  try {
    return players._createContextMenu(players._getContextMenuOptions, ".pl-row", { container: element, hookName: "getUserContextOptions", parentClassHooks: false, fixed: true });
  } catch (error) {
    console.warn(`${MODULE_ID} | Couldn't add Foundry's user menu to the player list`, error);
    return null;
  }
}

function onClick(event) {
  const arrow = event.target?.closest?.(".pl-arrow");
  const tool = event.target?.closest?.(".pl-tool");
  if (!arrow && !tool) return;
  event.preventDefault?.();
  const hidden = Boolean(setting("playerListHidden", false));
  // the arrow brings hidden players back too; minimize closes what the arrow opened
  if (arrow) state.open = hidden || !state.open;
  else state.open = false;
  const next = tool ? !hidden : false;
  if (next !== hidden) globalThis.game?.settings?.set?.(MODULE_ID, "playerListHidden", next);
  syncPlayerList();
}

/** Show, refresh and place the list while the HUD or the bar is up; remove it otherwise. */
export function syncPlayerList(doc = globalThis.document) {
  const body = doc?.body;
  if (!body?.classList?.contains) return;
  const covered = body.classList.contains("arc-hud-active") || body.classList.contains("arc-explore-active");
  const anchor = covered ? anchorBox(doc) : null;
  const top = anchor ? coverTop(doc) : null;
  let element = doc.getElementById?.(ID);
  if (!anchor || top === null) {
    element?.remove?.();
    state.markup = "";
    body.classList.remove("arc-players-own");
    return;
  }
  if (!element) {
    element = doc.createElement("aside");
    element.id = ID;
    element.className = "arc-players";
    element.addEventListener?.("click", onClick);
    body.append(element);
    attachUserMenu(element);
    state.markup = "";
  }
  renderList(element);
  mirrorTheme(element, anchor.root);
  const place = placement(anchor, top, globalThis.window?.innerHeight ?? 0);
  element.style.left = `${place.left}px`;
  element.style.bottom = `${place.bottom}px`;
  element.style.width = `${place.width}px`;
  element.style.scale = String(place.scale);
  body.classList.add("arc-players-own");
}

let frame = 0;
let later = 0;
/** Sync on the next frame, and again once opening and closing animations have finished. */
export function queuePlayerList() {
  const win = globalThis.window;
  if (!win?.requestAnimationFrame) return syncPlayerList();
  if (!frame) frame = win.requestAnimationFrame(() => { frame = 0; syncPlayerList(); });
  win.clearTimeout?.(later);
  later = win.setTimeout?.(() => syncPlayerList(), 320);
}

const watched = new WeakSet();
let observer = null;
/** Follow an ArcHUD element's size (the composer's top edge drags, the HUD's size changes). */
export function watchCover(element) {
  const Observer = globalThis.ResizeObserver;
  if (!element || !Observer || watched.has(element)) return;
  observer ??= new Observer(() => queuePlayerList());
  observer.observe(element);
  watched.add(element);
}

/** A ping another client sent. */
export function hearPing(data, now = Date.now()) {
  if (data?.type !== "ping" || typeof data.user !== "string") return false;
  const ms = Number(data.ms);
  if (Number.isFinite(ms)) state.pings.set(data.user, { ms, at: now });
  else state.pings.delete(data.user);
  return true;
}

function sendPing() {
  const game = globalThis.game;
  if (!game?.socket || !game.user) return;
  const ms = ownLatency();
  game.socket.emit(SOCKET, { type: "ping", user: game.user.id, ms: Number.isFinite(ms) ? Math.round(ms) : null });
}

function tick() {
  const element = globalThis.document?.getElementById?.(ID);
  if (element) renderList(element);
}

export function registerPlayerList() {
  globalThis.window?.addEventListener?.("resize", () => queuePlayerList());
  const Hooks = globalThis.Hooks;
  for (const hook of ["updateUser", "createUser", "deleteUser"]) Hooks?.on?.(hook, () => queuePlayerList());
  Hooks?.on?.("userConnected", (user, connected) => {
    if (!connected) state.pings.delete(user?.id);
    // a newcomer hears everyone's ping at once
    else if (user?.id !== globalThis.game?.user?.id) sendPing();
    queuePlayerList();
  });
  Hooks?.once?.("ready", () => {
    globalThis.game?.socket?.on?.(SOCKET, data => { if (hearPing(data)) tick(); });
    sendPing();
    state.pinger = globalThis.setInterval?.(sendPing, PING_EVERY);
    state.timer = globalThis.setInterval?.(tick, TICK);
  });
}
