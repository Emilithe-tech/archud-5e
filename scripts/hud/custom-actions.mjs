/**
 * The GM's changes to actions: what an action costs (an action, a bonus action, a reaction, nothing), how many attacks it
 * holds, what it includes (a Dash, another action…) and who it's for (one creature or everyone). For content whose rules
 * text the HUD reads wrong, or a house rule. Kept in the world setting actionChanges, by the feature's identifier (and
 * its activity's name when it has several), with "@<actor id>" for one creature's. One creature's change comes before
 * everyone's; either comes before what the HUD reads from the text (features.mjs).
 */
import { MODULE_ID, number, setting } from "./constants.mjs";
import { identifierOf, slugify } from "./features.mjs";

export const CHANGE_SETTING = "actionChanges";
export const CHANGE_COSTS = Object.freeze(["action", "bonus", "reaction", "free"]);
/** What an action can be given to include, in the order the editor lists them. */
export const CHANGE_KINDS = Object.freeze(["dash", "disengage", "dodge", "action", "bonus", "swap"]);
const MOST = 9;

const sizeOf = activities => (typeof activities?.size === "number" ? activities.size : Array.isArray(activities) ? activities.length : Object.keys(activities ?? {}).length);
/** The key changes to an item's action are kept by: its identifier, and the activity's name when it has more than one. */
export function slugOfItem(item, activity = null) {
  const own = identifierOf(item);
  return activity && activity.name && sizeOf(item?.system?.activities) > 1 ? `${own}.${slugify(activity.name)}` : own;
}
/** The key for a HUD action, or for an item. */
export const actionSlug = action => String(action?.changeSlug || (action?.actionSlug ? `std.${action.actionSlug}` : "") || (action?.system ? slugOfItem(action) : "") || slugify(action?.name));
export const changeKey = (slug, actorId = "") => (actorId ? `${slug}@${actorId}` : slug);

/** Every change, by key. */
export function allChanges() {
  const stored = setting(CHANGE_SETTING, {});
  return stored && typeof stored === "object" ? stored : {};
}

/** The change for this creature's action: its own first, then everyone's; null when the action is as written. */
export function changeFor(actor, slug) {
  if (!slug) return null;
  const changes = allChanges();
  return (actor?.id ? changes[changeKey(slug, actor.id)] : null) ?? changes[changeKey(slug)] ?? null;
}

/** A change's cost as the HUD's costs are written; null when the change leaves the cost alone. */
export function changeCost(change) {
  const cost = String(change?.cost ?? "");
  return CHANGE_COSTS.includes(cost) ? { type: cost, actions: cost === "free" ? 0 : 1 } : null;
}
export const changedCost = (actor, action) => changeCost(changeFor(actor, actionSlug(action)));

const rowsOf = effects => [
  effects?.dash ? "dash" : "", effects?.disengage ? "disengage" : "", effects?.dodge ? "dodge" : "",
  effects?.actions ? "action" : "", effects?.bonus ? "bonus" : "", effects?.swap ? "swap" : ""
].filter(Boolean).map(kind => ({ kind, count: kind === "action" ? number(effects.actions, 1) : kind === "bonus" ? number(effects.bonus, 1) : 1 }));

/** What using the action changes, with the GM's change: the same shape features.mjs reads from the text. */
export function changedEffects(change, read = {}) {
  if (!change) return read;
  const out = Array.isArray(change.includes) ? {} : { ...read };
  for (const row of Array.isArray(change.includes) ? change.includes : []) {
    if (["dash", "disengage", "dodge", "swap"].includes(row.kind)) out[row.kind] = true;
    if (row.kind === "action") out.actions = number(row.count, 1);
    if (row.kind === "bonus") out.bonus = number(row.count, 1);
  }
  const attacks = Number(change.attacks);
  if (Number.isFinite(attacks) && change.attacks !== null) out.attacks = Math.max(0, attacks);
  if (out.attacks && read.unarmed) out.unarmed = true;
  if (!out.attacks) { delete out.attacks; delete out.unarmed; }
  return out;
}

/** A cost as the editor's choice. */
export const costChoice = cost => (CHANGE_COSTS.includes(cost?.type) ? cost.type : "free");

/** The action as the HUD reads it, for the editor. */
export const plainReading = (cost, effects = {}) => ({ cost, attacks: number(effects?.attacks), effects: effects ?? {} });

/**
 * What the editor starts from: the change already made for this action (its own or everyone's), else the action as the
 * HUD reads it. `read` is that reading (plainReading).
 */
export function changeDraft(actor, action, read = {}) {
  const slug = actionSlug(action);
  const own = actor?.id ? allChanges()[changeKey(slug, actor.id)] : null;
  const change = own ?? allChanges()[changeKey(slug)] ?? null;
  return {
    slug, name: String(action?.name ?? slug), actorId: actor?.id ?? "", actorName: String(actor?.name ?? ""),
    for: change ? (own ? "self" : "all") : "self",
    cost: change?.cost ? String(change.cost) : costChoice(read.cost),
    attacks: Number.isFinite(Number(change?.attacks)) && change?.attacks !== null && change ? number(change.attacks) : number(read.attacks),
    includes: Array.isArray(change?.includes) ? change.includes.map(row => ({ ...row })) : rowsOf(read.effects),
    changed: Boolean(change)
  };
}

/** The change a draft saves. */
export function draftChange(draft) {
  return {
    name: String(draft.name ?? ""), actorName: draft.for === "self" ? String(draft.actorName ?? "") : "",
    cost: CHANGE_COSTS.includes(String(draft.cost)) ? String(draft.cost) : "",
    attacks: draft.attacks === null || draft.attacks === "" ? null : Math.max(0, Math.min(MOST, Math.round(number(draft.attacks)))),
    // null: what it includes is left as written (a change added in the settings with only its cost)
    includes: !Array.isArray(draft.includes) ? null : draft.includes.filter(row => CHANGE_KINDS.includes(row.kind)).map(row => ({ kind: row.kind, count: Math.max(1, Math.min(MOST, Math.round(number(row.count, 1)))) }))
  };
}

/** The key a draft saves under. */
export const draftKey = draft => changeKey(draft.slug, draft.for === "self" ? draft.actorId : "");

/**
 * Save a draft as the GM's change. One creature's comes before everyone's for it; saving it for everyone drops that
 * creature's own, so the newer change is the one it gets.
 */
export async function saveChange(draft) {
  if (!globalThis.game?.user?.isGM) return false;
  const next = { ...allChanges(), [draftKey(draft)]: draftChange(draft) };
  if (draft.for === "all" && draft.actorId) delete next[changeKey(draft.slug, draft.actorId)];
  await globalThis.game.settings.set(MODULE_ID, CHANGE_SETTING, next);
  return true;
}

/** Whether a draft says just what the rules text says, so saving it means no change at all. */
export function sameAsRead(draft, read = {}) {
  const clean = value => JSON.stringify({ cost: String(value.cost), attacks: number(value.attacks), includes: draftChange(value).includes });
  return clean({ cost: costChoice(read.cost), attacks: number(read.attacks), includes: rowsOf(read.effects) }) === clean(draft);
}

/** Remove a change (Reset, or × on the settings page). */
export async function removeChange(key) {
  if (!globalThis.game?.user?.isGM) return false;
  const next = { ...allChanges() };
  if (!(key in next)) return false;
  delete next[key];
  await globalThis.game.settings.set(MODULE_ID, CHANGE_SETTING, next);
  return true;
}

/** What a change includes in words: "Dash, Disengage, 2 more actions". `name(kind)` names a kind. */
export function includesText(includes = [], name) {
  return includes.map(row => `${number(row.count, 1) > 1 ? `${number(row.count, 1)} ` : ""}${name(row.kind)}`).join(", ");
}

/** The settings page's list: every change, by action name then who it's for. */
export function changeRows(changes = allChanges()) {
  return Object.entries(changes).map(([key, change]) => {
    const [slug, actorId = ""] = key.split("@");
    return { key, slug, actorId, change };
  }).sort((a, b) => String(a.change.name || a.slug).localeCompare(String(b.change.name || b.slug)) || a.actorId.localeCompare(b.actorId));
}

/**
 * Save a draft from an editor: as a change, or, when it says just what the text says, by removing the change (one
 * creature's is kept when everyone else has a change of their own).
 */
export async function applyDraft(draft, read = {}) {
  const others = draft.for === "self" && allChanges()[changeKey(draft.slug)];
  if (sameAsRead(draft, read) && !others) {
    await removeChange(draftKey(draft));
    if (draft.for === "all" && draft.actorId) await removeChange(changeKey(draft.slug, draft.actorId));
    return true;
  }
  return saveChange(draft);
}

/** A draft put back to the reading; who it's for is kept. */
export const resetDraft = (draft, read = {}) => ({ ...draft, cost: costChoice(read.cost), attacks: number(read.attacks), includes: rowsOf(read.effects) });

/** A draft's value changed from an editor: cost or who it's for, an include's kind or count, or the attacks. */
export function editDraft(draft, { field, index = -1, value }) {
  const next = { ...draft, includes: Array.isArray(draft.includes) ? draft.includes.map(row => ({ ...row })) : null };
  const row = next.includes?.[index];
  if (field === "cost" && (CHANGE_COSTS.includes(String(value)) || (value === "" && draft.settings))) next.cost = String(value);
  if (field === "for" && ["self", "all"].includes(value)) next.for = value;
  if (field === "attacks") next.attacks = Math.max(0, Math.min(MOST, Math.round(number(value))));
  if (row && field === "kind" && CHANGE_KINDS.includes(String(value))) next.includes[index] = { kind: value, count: row.count };
  if (row && field === "count") row.count = Math.max(1, Math.min(MOST, Math.round(number(value, 1))));
  if (field === "add") next.includes = [...(next.includes ?? []), { kind: CHANGE_KINDS.find(kind => !(next.includes ?? []).some(entry => entry.kind === kind)) ?? CHANGE_KINDS[0], count: 1 }];
  if (row && field === "remove") next.includes.splice(index, 1);
  return next;
}

/** A saved change, as the settings page's editor starts from it. */
export function storedDraft(key, change = {}) {
  const [slug, actorId = ""] = String(key).split("@");
  return {
    key, slug, actorId, actorName: String(change.actorName ?? ""), name: String(change.name || slug), for: actorId ? "self" : "all",
    cost: String(change.cost ?? ""), attacks: number(change.attacks),
    includes: Array.isArray(change.includes) ? change.includes.map(row => ({ ...row })) : null, settings: true
  };
}

/** A new change from the settings page: named by the GM, for everyone, with its cost and parts left as written. */
export const newDraft = () => ({ key: "", slug: "", actorId: "", actorName: "", name: "", for: "all", cost: "", attacks: 0, includes: null, settings: true, fresh: true });

/** Save the settings page's draft; a change moved to someone else (For) leaves its old key. */
export async function saveStoredDraft(draft) {
  const slug = draft.fresh ? slugify(draft.name) : draft.slug;
  if (!slug) return false;
  const next = { ...draft, slug };
  const saved = await saveChange(next);
  if (saved && draft.key && draft.key !== draftKey(next)) await removeChange(draft.key);
  return saved;
}
