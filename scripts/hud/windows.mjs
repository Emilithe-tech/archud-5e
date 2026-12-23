/**
 * One user can have Foundry open in more than one window. Foundry tells them apart only as the same user, so the
 * windows of one user find each other over the module's socket: the one open longest leads, and only it runs the
 * automations that one client should run (turn start, Study reveals, movement). A window that closes says
 * goodbye; one that stops answering is forgotten after a while.
 */
import { MODULE_ID } from "./constants.mjs";

export const WINDOW_ID = globalThis.foundry?.utils?.randomID?.(16) ?? Math.random().toString(36).slice(2, 18);
const SOCKET = `module.${MODULE_ID}`;
const BEAT = 30_000;
const STALE = 75_000;
const TYPES = new Set(["windowHello", "windowHere", "windowBeat"]);

let opened = Date.now();
const others = new Map(); // window id -> { opened, seen }

/** Whether this window leads its user's windows: none of the others it has heard from lately was open first. */
export function isLeadWindow(now = Date.now()) {
  for (const [id, other] of others) {
    if (now - other.seen > STALE) { others.delete(id); continue; }
    if (other.opened < opened || (other.opened === opened && id < WINDOW_ID)) return false;
  }
  return true;
}

/** What another window said on the socket. Only this user's windows count. */
export function hearWindow(data, { user = globalThis.game?.user, now = Date.now(), reply = null } = {}) {
  if (!data || data.window === WINDOW_ID || !user?.id || data.user !== user.id) return false;
  if (data.type === "windowBye") return others.delete(data.window);
  if (!TYPES.has(data.type)) return false;
  others.set(String(data.window), { opened: Number(data.opened) || 0, seen: now });
  if (data.type === "windowHello") reply?.("windowHere");
  return true;
}

/** For tests: start over as a window opened at this time. */
export function resetWindows(at = Date.now()) {
  opened = at;
  others.clear();
}

export function registerWindows() {
  const socket = globalThis.game?.socket;
  if (!socket) return;
  const say = type => socket.emit(SOCKET, { type, user: globalThis.game?.user?.id, window: WINDOW_ID, opened });
  socket.on(SOCKET, data => { hearWindow(data, { reply: say }); });
  say("windowHello");
  setInterval(() => say("windowBeat"), BEAT);
  globalThis.addEventListener?.("pagehide", () => say("windowBye"));
}
