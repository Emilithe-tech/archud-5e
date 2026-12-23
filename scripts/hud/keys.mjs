/**
 * ArcHUD's hotkeys, set right in its settings window. The keys are Foundry's own keybindings (saved by
 * game.keybindings.set, so Configure Controls shows the same), registered once from HOTKEYS: General (Turn ArcHUD on or
 * off, Close the composer), then Hotkey 1 to Hotkey 10.
 */

import { MODULE_ID } from "./constants.mjs";

const L = key => globalThis.game?.i18n?.localize?.(key) ?? key;
const F = (key, data) => globalThis.game?.i18n?.format?.(key, data) ?? key;
const K = key => `ARCHUD.ActionHud.Keybinding.${key}`;

/** The card hotkeys' digits, in the order they show: 1 to 9, then 0 (Hotkey 10). */
const DIGITS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0];

/** Every ArcHUD hotkey: its action id, group, name and description (lang keys), and the keys it starts with. */
export const HOTKEYS = [
  { action: "toggleHud", group: "general", name: K("Toggle"), hint: K("ToggleHint"), keys: [] },
  { action: "actionHudBack", group: "general", name: K("Back"), hint: K("BackHint"), keys: [{ key: "Escape", modifiers: [] }] },
  ...DIGITS.map((digit, i) => ({
    action: `actionHudCard${digit}`, group: "cards", digit, name: K(`Card${i + 1}`), hint: K(`CardHint${i + 1}`),
    keys: [{ key: `Digit${digit}`, modifiers: [] }]
  }))
];
export const KEY_GROUPS = [{ id: "general", icon: "fa-keyboard" }, { id: "cards", icon: "fa-layer-group" }];

/* ---------- a key as text ---------- */

const MOD_ORDER = ["Control", "Shift", "Alt"];
const MOD_TEXT = { Control: "Ctrl", Shift: "Shift", Alt: "Alt" };
const NAMED = {
  Escape: "Esc", Space: "Space", Backquote: "`", Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Backslash: "\\",
  Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/", Delete: "Del", Insert: "Ins", PageUp: "Page Up", PageDown: "Page Down",
  ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right", NumpadAdd: "Num +", NumpadSubtract: "Num -",
  NumpadMultiply: "Num *", NumpadDivide: "Num /", NumpadDecimal: "Num .", NumpadEnter: "Num Enter"
};
/** One key as the window shows it: "Shift + 1", "Ctrl + Q", "Esc". */
export function keyText(binding) {
  if (!binding?.key) return "";
  const code = String(binding.key);
  const key = NAMED[code] ?? code.replace(/^Key(?=.$)/, "").replace(/^Digit(?=.$)/, "").replace(/^Numpad(?=.$)/, "Num ");
  const mods = MOD_ORDER.filter(mod => (binding.modifiers ?? []).includes(mod)).map(mod => MOD_TEXT[mod]);
  return [...mods, key].join(" + ");
}
const sig = binding => keyText(binding);

/* ---------- reading a key from the keyboard ---------- */

const MODIFIER_CODES = /^(Shift|Control|Alt|Meta|OS)(Left|Right)?$|^(CapsLock|NumLock|ScrollLock|Fn|FnLock)$/;
/** The key a keydown sets: null while only Shift, Ctrl or Alt is held (the window keeps waiting). Cmd counts as Ctrl, as Foundry reads it. */
export function bindingFromEvent(event) {
  const code = event?.code;
  if (!code || MODIFIER_CODES.test(code) || event.isComposing) return null;
  const modifiers = [];
  if (event.ctrlKey || event.metaKey) modifiers.push("Control");
  if (event.shiftKey) modifiers.push("Shift");
  if (event.altKey) modifiers.push("Alt");
  return { key: code, modifiers };
}

/* ---------- the page ---------- */

const bindings = () => globalThis.game?.keybindings ?? null;
/** The keys a hotkey has now (its starting keys when Foundry's keybindings aren't there, as offline). */
export function currentKeys(hotkey) {
  const kb = bindings();
  if (!kb?.get || !kb.actions?.has?.(`${MODULE_ID}.${hotkey.action}`)) return hotkey.keys;
  try { return kb.get(MODULE_ID, hotkey.action) ?? []; } catch { return hotkey.keys; }
}
const same = (a, b) => a.length === b.length && a.every((binding, i) => sig(binding) === sig(b[i]));

/** The Hotkeys page: a group per heading, a row per hotkey. `waiting` is the hotkey whose new key is being pressed. A key another
 *  ArcHUD hotkey also has gets a note under the row (Foundry's own keys aren't counted: the number keys are its macro bar's too, and
 *  ArcHUD only takes them while the HUD shows its cards). */
export function keyPage({ waiting = null } = {}) {
  const now = new Map(HOTKEYS.map(hotkey => [hotkey.action, currentKeys(hotkey)]));
  const users = new Map();
  for (const hotkey of HOTKEYS) for (const binding of now.get(hotkey.action)) {
    const s = sig(binding);
    if (s) users.set(s, [...(users.get(s) ?? []), hotkey]);
  }
  return KEY_GROUPS.map(group => ({
    id: group.id, icon: group.icon, label: L(`ARCHUD.Settings.KeyGroup.${group.id}`),
    rows: HOTKEYS.filter(hotkey => hotkey.group === group.id).map(hotkey => {
      const keys = now.get(hotkey.action);
      const text = keys.map(keyText).filter(Boolean).join(", ");
      let clash = null;
      for (const binding of keys) {
        const other = (users.get(sig(binding)) ?? []).find(user => user !== hotkey);
        if (other) { clash = { name: L(other.name), rest: F("ARCHUD.Settings.KeyClash", { key: keyText(binding), name: L(other.name) }) }; break; }
      }
      return {
        action: hotkey.action, label: L(hotkey.name), tip: L(hotkey.hint), text, set: Boolean(text), waiting: waiting === hotkey.action,
        changed: !same(keys, hotkey.keys), clash
      };
    })
  }));
}

/* ---------- saving ---------- */

const hotkeyOf = action => HOTKEYS.find(hotkey => hotkey.action === action);
/** Give a hotkey one key (null: no key). */
export async function setKey(action, binding) {
  if (!hotkeyOf(action) || !bindings()?.set) return;
  await bindings().set(MODULE_ID, action, binding ? [binding] : []);
}
/** Put a hotkey's key back to the one it starts with. */
export async function resetKey(action) {
  const hotkey = hotkeyOf(action);
  if (!hotkey || !bindings()?.set) return;
  await bindings().set(MODULE_ID, action, hotkey.keys.map(binding => ({ ...binding, modifiers: [...binding.modifiers] })));
}
/** Every hotkey back to its starting key (the page's Reset). */
export async function resetKeys() {
  for (const hotkey of HOTKEYS) await resetKey(hotkey.action);
}
