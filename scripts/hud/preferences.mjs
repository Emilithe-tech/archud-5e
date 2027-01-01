import { HUD_WORKSPACES, MODULE_ID } from "./constants.mjs";

const FLAG = "preferences";

function actorKey(actor) {
  return String(actor?.uuid ?? actor?.id ?? "actor").replace(/[^A-Za-z0-9_-]/g, "_");
}

function uniqueStrings(values, limit = 60) {
  return [...new Set((Array.isArray(values) ? values : []).map(value => String(value ?? "").trim()).filter(Boolean))].slice(0, limit);
}

/**
 * Per-roll choices (advantage, a bonus, a hidden roll) apply once and are never remembered; neither is what an attack was
 * made as (that follows the turn), nor the slot a spell was cast with (the lowest one left is offered again) or how much a feature spent.
 */
const ONE_OFF = new Set(["twice", "bonus", "secret", "as", "castOption", "amount", "dc"]);

/** Remembered composer choices without the one-off ones. */
export function rememberedSelections(source = {}) {
  return Object.fromEntries(Object.entries(source ?? {}).filter(([key]) => !ONE_OFF.has(key)));
}

/** A plan keeps every choice made for it. */
function planSelections(source = {}) {
  if (!source || typeof source !== "object" || Array.isArray(source)) return {};
  return Object.fromEntries(Object.entries(source).slice(0, 40).map(([key, value]) => [String(key).slice(0, 80), String(value ?? "").slice(0, 240)]));
}

function safeSelections(source = {}) {
  if (!source || typeof source !== "object" || Array.isArray(source)) return {};
  return Object.fromEntries(Object.entries(source).filter(([key]) => !ONE_OFF.has(key)).slice(0, 40).map(([key, value]) => [String(key).slice(0, 80), String(value ?? "").slice(0, 240)]));
}

function normalizePrepared(entries = []) {
  if (!Array.isArray(entries)) return [];
  return entries.slice(0, 12).flatMap((entry, index) => {
    const actionId = String(entry?.actionId ?? "").trim();
    if (!actionId) return [];
    const targets = (Array.isArray(entry.targets) ? entry.targets : []).slice(0, 20).flatMap(target => {
      const uuid = String(target?.uuid ?? "").trim();
      if (!uuid) return [];
      return [{ uuid, name: String(target?.name ?? "Target").slice(0, 120), img: String(target?.img ?? "").slice(0, 500) }];
    });
    return [{ id: String(entry.id ?? `${actionId}-${index}`).slice(0, 120), combatId: String(entry.combatId ?? "").slice(0, 120), actionId, selections: planSelections(entry.selections), targets }];
  });
}

function normalizeSaved(entries = []) {
  if (!Array.isArray(entries)) return [];
  return entries.slice(-24).flatMap((entry, index) => {
    const steps = (Array.isArray(entry?.steps) ? entry.steps : []).slice(0, 12).flatMap(step => {
      const actionId = String(step?.actionId ?? "").trim();
      return actionId ? [{ actionId, selections: safeSelections(step.selections) }] : [];
    });
    if (!steps.length) return [];
    return [{ id: String(entry.id ?? `saved-${index}`).slice(0, 120), name: String(entry?.name ?? "").slice(0, 120), steps }];
  });
}

export function defaultHudPreferences() {
  return {
    pins: [],
    recent: [],
    recentWeapons: [],
    prepared: [],
    remembered: {},
    saved: [],
    partyPins: [],
    filters: { domain: "", query: "", traits: [], tab: "favorites", timing: "all", favorites: "" },
    workspace: HUD_WORKSPACES.NORMAL,
    selectedCompanionUuid: "",
    reducedMotion: globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false
  };
}

export function normalizeHudPreferences(source = {}) {
  const defaults = defaultHudPreferences();
  const filters = source?.filters && typeof source.filters === "object" ? source.filters : {};
  return {
    ...defaults,
    ...source,
    pins: uniqueStrings(source?.pins, 24),
    recent: uniqueStrings(source?.recent, 24),
    recentWeapons: uniqueStrings(source?.recentWeapons, 12),
    prepared: normalizePrepared(source?.prepared),
    remembered: source?.remembered && typeof source.remembered === "object" ? source.remembered : {},
    saved: normalizeSaved(source?.saved),
    partyPins: uniqueStrings(source?.partyPins, 24),
    filters: { ...defaults.filters, ...filters, traits: uniqueStrings(filters.traits, 20) },
    selectedCompanionUuid: String(source?.selectedCompanionUuid ?? ""),
    reducedMotion: Boolean(source?.reducedMotion ?? defaults.reducedMotion)
  };
}

export function getHudPreferences(actor, user = globalThis.game?.user) {
  const all = user?.getFlag?.(MODULE_ID, FLAG) ?? {};
  return normalizeHudPreferences(all?.[actorKey(actor)] ?? {});
}

export async function setHudPreferences(actor, changes = {}, user = globalThis.game?.user) {
  if (!actor || !user?.setFlag) return normalizeHudPreferences(changes);
  const source = user.getFlag(MODULE_ID, FLAG) ?? {};
  const all = globalThis.foundry?.utils?.deepClone?.(source) ?? structuredClone(source);
  const key = actorKey(actor);
  const current = normalizeHudPreferences(all[key]);
  const merge = globalThis.foundry?.utils?.mergeObject;
  // Arrays are replaced wholesale; mergeObject would otherwise keep stale entries.
  const merged = merge ? merge(current, changes, { inplace: false, recursive: true }) : { ...current, ...changes };
  for (const [field, value] of Object.entries(changes)) if (Array.isArray(value)) merged[field] = value;
  all[key] = normalizeHudPreferences(merged);
  await user.setFlag(MODULE_ID, `${FLAG}.${key}`, all[key]);
  return all[key];
}

/** Whether the creature a set of choices is kept for is still in the world. */
function stillHere(key) {
  const [, scene, token] = /^Scene_([A-Za-z0-9]{16})_Token_([A-Za-z0-9]{16})/.exec(key) ?? [];
  if (scene) return Boolean(globalThis.game?.scenes?.get?.(scene)?.tokens?.get?.(token));
  const [, actor] = /^Actor_([A-Za-z0-9]{16})$/.exec(key) ?? [];
  return !actor || Boolean(globalThis.game?.actors?.get?.(actor));
}

/** Forget the choices kept for creatures that are gone, so a GM's don't pile up with every monster they have played. */
export async function pruneHudPreferences(user = globalThis.game?.user) {
  const gone = Object.keys(user?.getFlag?.(MODULE_ID, FLAG) ?? {}).filter(key => !stillHere(key));
  if (gone.length) await user.update({ flags: { [MODULE_ID]: { [FLAG]: Object.fromEntries(gone.map(key => [key, globalThis._del])) } } });
  return gone.length;
}

export async function recordRecentAction(actor, actionId, selections = null, user = globalThis.game?.user) {
  if (!actor || !actionId) return null;
  const current = getHudPreferences(actor, user);
  const id = String(actionId);
  const changes = { recent: [id, ...current.recent.filter(entry => entry !== id)].slice(0, 12) };
  if (selections && typeof selections === "object" && Object.keys(selections).length) changes.remembered = { ...current.remembered, [id]: rememberedSelections(safeSelections(selections)) };
  return setHudPreferences(actor, changes, user);
}

export async function togglePinnedAction(actor, actionId, user = globalThis.game?.user) {
  const current = getHudPreferences(actor, user);
  const id = String(actionId ?? "");
  const pins = current.pins.includes(id) ? current.pins.filter(entry => entry !== id) : [...current.pins, id].slice(0, 12);
  return setHudPreferences(actor, { pins }, user);
}

export async function prepareHudAction(actor, actionId, selections = {}, targetTokens = [...(globalThis.game?.user?.targets ?? [])], user = globalThis.game?.user) {
  const current = getHudPreferences(actor, user);
  const combatId = String(globalThis.game?.combat?.id ?? "");
  const randomId = globalThis.foundry?.utils?.randomID?.(16) ?? `${Date.now()}-${current.prepared.length}`;
  const targets = targetTokens.map(token => {
    const document = token?.document ?? token;
    return { uuid: document?.uuid ?? token?.uuid ?? "", name: token?.actor?.name ?? document?.name ?? "Target", img: token?.actor?.img || document?.texture?.src || "" };
  }).filter(target => target.uuid);
  const entry = normalizePrepared([{ id: randomId, combatId, actionId, selections, targets }])[0];
  if (!entry) return current;
  return setHudPreferences(actor, { prepared: [...current.prepared.filter(prepared => prepared.combatId === combatId), entry].slice(-12) }, user);
}

/** The tokens a planned entry was aimed at that are still on the canvas. */
export function plannedTokens(entry, resolve = uuid => globalThis.fromUuidSync?.(uuid) ?? null) {
  return (entry?.targets ?? []).flatMap(target => {
    const document = target?.uuid ? resolve(target.uuid) : null;
    const token = document?.object ?? null;
    return token?.actor ? [token] : [];
  });
}

export async function removePreparedHudAction(actor, preparedId, user = globalThis.game?.user) {
  const current = getHudPreferences(actor, user);
  return setHudPreferences(actor, { prepared: current.prepared.filter(entry => entry.id !== preparedId) }, user);
}

export async function togglePartyPin(actor, memberId, user = globalThis.game?.user) {
  const current = getHudPreferences(actor, user);
  const id = String(memberId ?? "");
  if (!id) return current;
  const partyPins = current.partyPins.includes(id) ? current.partyPins.filter(entry => entry !== id) : [...current.partyPins, id].slice(0, 24);
  return setHudPreferences(actor, { partyPins }, user);
}

/** Save steps (action ids with their choices) as a named sequence. */
export async function saveHudSequence(actor, name, steps = [], user = globalThis.game?.user) {
  const current = getHudPreferences(actor, user);
  const entry = normalizeSaved([{ id: globalThis.foundry?.utils?.randomID?.(16) ?? `saved-${Date.now()}`, name, steps }])[0];
  if (!entry) return null;
  await setHudPreferences(actor, { saved: [...current.saved, entry].slice(-24) }, user);
  return entry;
}

export async function removeHudSequence(actor, savedId, user = globalThis.game?.user) {
  const current = getHudPreferences(actor, user);
  return setHudPreferences(actor, { saved: current.saved.filter(entry => entry.id !== savedId) }, user);
}
