/**
 * This turn → a Foundry macro. The steps picked on the Action History page become a script macro of the player's own,
 * named by them: in their macros, on the first free hotbar slot (so the HUD's Macros tab lists it too), exportable like
 * any macro. With ArcHUD on, running it plays the steps through the HUD, as the plan does (the turn counted, undo).
 * Without ArcHUD it plays them as a plain dnd5e macro (`playPlain`, copied into the script): the same attacks, spells,
 * features and items, straight through dnd5e. Either way: each step with its remembered choices, against the current
 * target, stopping at the first one that can't go, for the selected token's character when every step is one of its own
 * (a macro made on one kobold works on the next), else for the character it was made from.
 */
import { MODULE_ID } from "./constants.mjs";
import { executeHudAction } from "./execution.mjs";
import { rollDamageAfterStrike } from "./outcomes.mjs";
import { discoverHudActions } from "./discovery.mjs";
import { chosenCastOption } from "./availability.mjs";

const L = (key, data) => {
  const i18n = globalThis.game?.i18n;
  if (!i18n) return key;
  return data ? i18n.format(key, data) : i18n.localize(key);
};
const M = (key, data) => L(`ARCHUD.ActionHud.Macro.${key}`, data);

/** A step's name as the history shows it: "Attack (Longsword)", "Fire Breath". */
export function stepLabel(record, action = null) {
  if (action?.kind === "strike") return `${L("ARCHUD.ActionHud.DnD.Attack")} (${action.name})`;
  return record?.item && !String(record.actionName ?? "").includes(record.item) ? `${record.actionName} (${record.item})` : String(record?.actionName ?? "");
}

/** A spell's slot and level, for when it plays without ArcHUD (which works them out from the slots it reads). */
function castOf(action, selections) {
  const option = chosenCastOption(action, selections);
  return { level: Number(option?.level) || Number(action.rank) || 0, key: option?.key ?? "" };
}

/** What the macro keeps: the character it was made from and each step (id, what it's called, its kind, its choices). */
export function macroData(actor, records, actions = [], remembered = {}) {
  const steps = records.filter(record => record?.actionId).map(record => {
    const action = actions.find(entry => entry.id === record.actionId);
    const selections = { ...(remembered[record.actionId] ?? {}) };
    const step = { id: record.actionId, name: action?.name ?? record.actionName ?? "", kind: action?.kind ?? "", label: stepLabel(record, action), selections };
    if (action?.kind === "spell") step.cast = castOf(action, selections);
    return step;
  });
  return { actor: actor?.uuid ?? "", steps };
}

/** A step made from one of the character's actions, with the choices it was last used with. */
export function stepOf(action, selections = {}) {
  const step = { id: action.id, name: action.name ?? "", kind: action.kind ?? "", label: stepLabel({ actionName: action.name }, action), selections: { ...selections } };
  if (action.kind === "spell") step.cast = castOf(action, selections);
  return step;
}

/** Move a step from one place to another (dragging a row). Returns where the picked step went. */
export function moveStep(steps, from, to, pick = null) {
  if (from === to || from < 0 || from >= steps.length) return pick;
  const order = steps.map((_, index) => index);
  const [moved] = steps.splice(from, 1);
  order.splice(from, 1);
  const at = Math.max(0, Math.min(steps.length, to));
  steps.splice(at, 0, moved);
  order.splice(at, 0, from);
  return pick === null || pick === undefined ? pick : order.indexOf(pick);
}

/** Save edited steps into the macro: its data and its script, so it plays the new steps with or without ArcHUD. */
export async function saveMacroSteps(macro, steps) {
  const old = macro?.flags?.[MODULE_ID]?.history ?? {};
  const data = { actor: old.actor ?? "", steps: steps.map(step => ({ ...step, label: step.label || step.name, selections: { ...(step.selections ?? {}) } })) };
  await macro.update({ command: macroCommand(data, macro.name), [`flags.${MODULE_ID}.history`]: data });
  return data;
}

/** The macro's name: its steps, in order. */
export const macroName = data => data.steps.map(step => step.label || step.name).join(" + ").slice(0, 120) || "ArcHUD";

/**
 * The macro without ArcHUD: each step as dnd5e's own buttons would do it. An attack is used and rolled, and a hit rolls
 * its damage (its critical damage on a critical hit); a spell is cast with its slot; a feature or an item is used; a
 * standard action rolls its skill or is posted; a macro step runs that macro. Stops at the first step that can't go.
 * This function is copied into each macro's script, so it uses nothing but Foundry and dnd5e.
 */
export async function playPlain(data, { actor = null, token = null } = {}) {
  const steps = Array.isArray(data?.steps) ? data.steps : [];
  const warn = text => globalThis.ui?.notifications?.warn?.(text);
  const parts = id => String(id ?? "").split(":");
  const skills = { hide: "ste", search: "prc", study: "inv", influence: "per", escape: "ath" };
  const find = (who, step) => {
    const [kind, first, second] = parts(step.id);
    if (kind === "macro") return game.macros?.get?.(first) ?? game.macros?.getName?.(step.name) ?? null;
    if (kind === "std") return { standard: first };
    const items = Array.from(who?.items ?? []);
    const item = who?.items?.get?.(first) ?? items.find(entry => entry.name === step.name && (kind !== "spell" || entry.type === "spell")) ?? null;
    const activities = Array.from(item?.system?.activities ?? []);
    const id = step.selections?.activity || second;
    const activity = activities.find(entry => entry.id === id) ?? activities.find(entry => (kind === "strike" ? (entry.metadata?.like || entry.type) === "attack" : entry.activation?.type)) ?? activities[0];
    return activity ? { item, activity } : null;
  };
  const owned = who => who && (who.isOwner ?? true);
  const made = data?.actor ? globalThis.fromUuidSync?.(data.actor) ?? null : null;
  const candidates = [actor, token?.actor, made, game.user?.character].filter((who, index, list) => owned(who) && list.indexOf(who) === index);
  let who = null, best = 0;
  for (const candidate of candidates) {
    const count = steps.filter(step => find(candidate, step)).length;
    if (count > best) { who = candidate; best = count; }
    if (count === steps.length) break;
  }
  if (!who) { warn("None of this macro's actions are on a character you own."); return false; }
  const target = Array.from(game.user?.targets ?? [])[0] ?? null;
  const ownToken = token?.actor === who ? token : who.getActiveTokens?.()?.[0] ?? null;
  const quiet = { configure: false };
  for (const step of steps) {
    const found = find(who, step);
    if (!found) { warn(`${who.name} doesn't have ${step.label || step.name}.`); return false; }
    const kind = parts(step.id)[0];
    const picks = step.selections ?? {};
    if (kind === "macro") { await found.execute({ actor: who, token: ownToken }); continue; }
    if (kind === "std") {
      const skill = picks.statistic || skills[found.standard];
      if (skill) { if (!(await who.rollSkill?.({ skill }, quiet, {}))?.length) return false; }
      else await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor: who }), content: `<p><strong>${step.name}</strong></p>` });
      continue;
    }
    const { activity } = found;
    const usage = await activity.use({ subsequentActions: false, ...(kind === "spell" && step.cast?.key ? { spell: { slot: step.cast.key } } : {}), ...(picks.amount > 1 ? { scaling: picks.amount - 1 } : {}) }, quiet, {});
    if (!usage) return false;
    const origin = usage.message?.id ? { data: { system: { origin: usage.message.id } } } : {};
    if ((activity.metadata?.like || activity.type) === "attack") {
      const ac = target?.actor?.system?.attributes?.ac?.value;
      const [roll] = (await activity.rollAttack({ ...(picks.mode ? { attackMode: picks.mode } : {}), ...(picks.ammo ? { ammunition: picks.ammo } : {}), ...(Number.isFinite(ac) ? { target: ac } : {}) }, quiet, origin)) ?? [];
      if (!roll) return false;
      if (roll.isCritical || (Number.isFinite(ac) && !roll.isFumble && roll.total >= ac)) await activity.rollDamage({ isCritical: Boolean(roll.isCritical), ...(picks.mode ? { attackMode: picks.mode } : {}) }, quiet, origin);
    }
  }
  return true;
}

/** The script the macro runs: its steps, then ArcHUD when it's on, else the plain dnd5e player above. */
export function macroCommand(data, name = macroName(data)) {
  const title = String(name).replace(/\s+/g, " ");
  return [
    `// ${title}: steps from ArcHUD's Action History (${data.steps.map(step => step.label || step.name).join(", ").replace(/\s+/g, " ")}).`,
    "// With ArcHUD on, they play through the HUD (the turn counted, undo). Without it, as a plain dnd5e macro.",
    `const history = ${JSON.stringify(data, null, 2)};`,
    "if (game.arcHud?.runSteps) return game.arcHud.runSteps(history, { actor, token, event: scope?.event });",
    `return (${playPlain.toString()})(history, { actor, token });`
  ].join("\n");
}

/** Ask for the macro's name, the steps' names filled in. Null when the player closes it. */
export async function askMacroName(suggested) {
  const Dialog = globalThis.foundry?.applications?.api?.DialogV2;
  if (!Dialog?.prompt) return suggested;
  const value = globalThis.foundry?.utils?.escapeHTML?.(suggested) ?? suggested;
  const name = await Dialog.prompt({
    window: { title: M("NameTitle"), icon: globalThis.CONFIG?.Macro?.sidebarIcon ?? "fa-solid fa-code" },
    content: `<div class="form-group"><label>${M("Name")}</label><input type="text" name="name" value="${value}" autofocus></div>`,
    ok: { label: M("Save"), icon: "fa-solid fa-floppy-disk", callback: (event, button) => button.form.elements.name.value },
    render: (event, dialog) => dialog.element?.querySelector?.("input[name=name]")?.select?.(),
    rejectClose: false
  }).catch(() => null);
  if (name === null || name === undefined) return null;
  return String(name).trim() || suggested;
}

/** Make the macro and put it on the first free hotbar slot. Returns { macro, slot } or null. */
export async function createHistoryMacro(actor, records, { actions = [], remembered = {}, ask = askMacroName } = {}) {
  const game = globalThis.game;
  if (!game?.user?.can?.("MACRO_SCRIPT")) {
    globalThis.ui?.notifications?.warn?.(M("NoPermission"));
    return null;
  }
  const data = macroData(actor, records, actions, remembered);
  if (!data.steps.length) return null;
  const name = await ask(macroName(data));
  if (!name) return null;
  const first = actions.find(entry => entry.id === data.steps[0].id);
  const MacroClass = globalThis.CONFIG?.Macro?.documentClass ?? globalThis.Macro;
  const macro = await MacroClass.create({
    name, type: "script", command: macroCommand(data, name), img: first?.img || "icons/svg/dice-target.svg",
    flags: { [MODULE_ID]: { history: data } }
  });
  if (!macro) return null;
  let slot = null;
  try {
    await game.user.assignHotbarMacro(macro, null);
    slot = Number(Object.entries(game.user.hotbar ?? {}).find(([, id]) => id === macro.id)?.[0]) || null;
  } catch {
    slot = null;  // a full hotbar: the macro is still in the Macros directory
  }
  return { macro, slot };
}

/** Each step's action on this actor: by id, else by kind and name (another creature of the same kind). */
export function resolveSteps(actor, steps, actions = discoverHudActions(actor)) {
  return steps.map(step => actions.find(action => action.id === step.id)
    ?? actions.find(action => action.name === step.name && (!step.kind || action.kind === step.kind)) ?? null);
}

/** Who the macro plays for: the selected token's character when it has every step, else the one it was made from. */
export async function macroActor(data, { actor = null, token = null } = {}) {
  const user = globalThis.game?.user;
  const owned = candidate => candidate && (candidate.isOwner ?? candidate.testUserPermission?.(user, "OWNER") ?? true);
  const here = actor ?? token?.actor ?? null;
  const made = data?.actor ? globalThis.fromUuidSync?.(data.actor) ?? null : null;
  const candidates = [here, made, user?.character].filter((entry, index, list) => owned(entry) && list.indexOf(entry) === index);
  let best = null, bestCount = -1;
  for (const candidate of candidates) {
    const found = resolveSteps(candidate, data.steps).filter(Boolean).length;
    if (found === data.steps.length) return candidate;
    if (found > bestCount) { best = candidate; bestCount = found; }
  }
  return bestCount > 0 ? best : null;
}

/** A spell step's slot as this character has it now: the slot it was saved with, else one of its level, else the lowest left. */
function castPicks(step, action) {
  const picks = { ...(step.selections ?? {}) };
  delete picks.castOption;
  if (action.kind !== "spell" || !step.cast?.level) return picks;
  const options = action.castOptions ?? [];
  const option = options.find(entry => entry.key === step.cast.key && entry.usable) ?? options.find(entry => entry.level === step.cast.level && entry.usable);
  return option ? { ...picks, castOption: String(option.index) } : picks;
}

/** Run a macro made from the Action History. */
export async function runSteps(data, scope = {}) {
  const steps = Array.isArray(data?.steps) ? data.steps : [];
  if (!steps.length) return false;
  const actor = await macroActor(data, scope);
  if (!actor) {
    globalThis.ui?.notifications?.warn?.(M("NoActor"));
    return false;
  }
  const actions = resolveSteps(actor, steps);
  const targetToken = [...(globalThis.game?.user?.targets ?? [])][0] ?? null;
  for (const [index, step] of steps.entries()) {
    const action = actions[index];
    if (!action) {
      globalThis.ui?.notifications?.warn?.(M("Missing", { name: step.label || step.name, actor: actor.name }));
      break;
    }
    const result = await executeHudAction(actor, action.id, { selections: castPicks(step, action), targetToken, event: scope.event ?? null });
    if (!result?.success) break;
    await rollDamageAfterStrike(actor, action, result, step.selections ?? {});
  }
  globalThis.game?.arcHud?.refresh?.(["main", "hero", "rail"]);
  return true;
}
