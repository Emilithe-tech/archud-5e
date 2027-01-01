/**
 * The single entry point that runs a HUD action through dnd5e's own activities, then charges the turn and records an
 * undo entry. The system still does the rolls, the resource use, the effects and the chat cards; the HUD only answers
 * its dialogs from the composer.
 */
import { asHud } from "./sheet-sync.mjs";
import { MODULE_ID, number, setting } from "./constants.mjs";
import { chosenCastOption, evaluateActionAvailability } from "./availability.mjs";
import { scaledActivity } from "./stock.mjs";
import { discoverHudActions } from "./discovery.mjs";
import { attackWays, commandCompanion, creditFor, ensureCombatEconomy, settle, standCost } from "./economy.mjs";
import { commandLine } from "./companion-hud.mjs";
import { activitiesOf, activityOfItem, hasCondition, kindOf, list, resolved, rulesVersion } from "./dnd5e.mjs";
import { recordRecentAction } from "./preferences.mjs";
import { saveNote } from "./save-prompt.mjs";
import { actionUndoRecord, appendUndoChanges } from "./undo.mjs";
import { rulePage, standardAction, studySkill } from "./standard.mjs";

const cancelled = { success: false, reason: "Cancelled or did not complete." };
const L = (key, fallback = key) => { const text = globalThis.game?.i18n?.localize?.(key); return text && text !== key ? text : fallback; };

/* ---------- what the composer picked, as dnd5e's roll options ---------- */

/** Advantage, disadvantage, a situational bonus and a hidden roll, as picked in the composer. */
export function rollChoices(selections = {}) {
  const bonus = Math.trunc(number(selections.bonus));
  return {
    ...(selections.twice === "keep-higher" ? { advantage: true } : {}),
    ...(selections.twice === "keep-lower" ? { disadvantage: true } : {}),
    ...(bonus ? { rolls: [{ parts: ["@situational"], data: { situational: bonus } }] } : {})
  };
}
export const messageMode = selections => (selections?.secret ? { rollMode: "blind" } : {});
const QUIET = Object.freeze({ configure: false });

/** dnd5e's own description of a target, for its roll and its chat card. */
export function targetDescriptor(token) {
  const document = token?.document ?? token;
  const actor = document?.actor;
  if (!actor) return null;
  const ac = actor.statuses?.has?.("coverTotal") ? null : actor.system?.attributes?.ac?.value;
  return { actor: actor.uuid, ac: ac ?? null, img: document.texture?.src ?? actor.img, name: document.name, token: document.uuid };
}

/* ---------- attacks ---------- */

/** The item and activity a HUD action runs. */
export function findActivity(actor, action, selections = {}) {
  const item = actor?.items?.get?.(action?.itemId ?? action?.spellId) ?? null;
  const id = selections?.activity || action?.activityId;
  const activity = item ? activityOfItem(item, id) ?? activityOfItem(item, action?.activityId) ?? null : null;
  return activity ? { item, activity } : null;
}
/** For attacks: the weapon and its attack activity. */
export const findStrike = findActivity;

/** How a weapon can be used: in one hand, two hands, thrown… without the off-hand versions, which the extra attack picks. */
export function attackModes(item) {
  return list(item?.system?.attackModes).filter(mode => mode?.value && !mode.rule);
}
export const mainModes = item => attackModes(item).filter(mode => !/offhand/.test(mode.value));

/** The mode an attack is rolled in: the one picked, else the last used; the off-hand version for the extra attack. */
export function attackMode(item, activity, selections = {}, { offhand = false } = {}) {
  const modes = attackModes(item);
  const main = mainModes(item);
  const last = item?.flags?.dnd5e?.last?.[activity?.id]?.attackMode ?? "";
  const picked = main.find(mode => mode.value === selections.mode) ?? main.find(mode => mode.value === String(last).replace(/-?offhand$/, "")) ?? main[0] ?? null;
  if (!offhand) return picked?.value ?? null;
  const other = modes.find(mode => mode.value === (picked?.value === "thrown" ? "thrown-offhand" : "offhand"));
  return other?.value ?? picked?.value ?? "offhand";
}

/** Put dnd5e's own Unarmed Strike on the sheet for a character that hasn't got one. */
async function addUnarmedStrike(actor) {
  const packs = rulesVersion() === "modern" ? ["dnd5e.equipment24", "dnd5e.items"] : ["dnd5e.items", "dnd5e.equipment24"];
  for (const name of packs) {
    const pack = globalThis.game?.packs?.get?.(name);
    const index = await pack?.getIndex?.({ fields: ["system.identifier"] });
    const entry = list(index).find(candidate => candidate.system?.identifier === "unarmed-strike" || candidate.name === "Unarmed Strike");
    const source = entry ? await pack.getDocument(entry._id) : null;
    if (!source) continue;
    const data = source.toObject();
    delete data._id;
    data.system = { ...data.system, equipped: true, proficient: 1 };
    const [item] = await actor.createEmbeddedDocuments("Item", [data]);
    if (item) return item;
  }
  return null;
}

async function runStrike(actor, action, { selections, targetToken, economy }) {
  let found = findStrike(actor, action);
  let run = action;
  if (!found && action.addsItem) {
    const item = await addUnarmedStrike(actor);
    const activity = activitiesOf(item).find(entry => kindOf(entry) === "attack");
    if (activity) { found = { item, activity }; run = { ...action, itemId: item.id, activityId: activity.id }; }
  }
  if (!found) return { ...cancelled, reason: L("ARCHUD.ActionHud.DnD.Gone", "That attack is no longer on the sheet.") };
  const { item, activity } = found;
  const { ways, pick } = attackWays(economy, actor, run, { selections });
  const way = ways.find(entry => entry.id === pick);
  const usage = await activity.use({ ...usageOptions(action, selections), create: { measuredTemplate: false } }, { ...QUIET }, {});
  if (!usage) return cancelled;
  const carried = new Map(list(actor.items).filter(entry => entry.system?.quantity !== undefined).map(entry => [entry.id, number(entry.system.quantity)]));
  const rolled = await rollAttackWith(actor, { item, activity: activityAt(actor, run, selections) ?? activity }, { selections, targetToken, usage: usage.message, offhand: Boolean(way?.offhand), cleave: Boolean(way?.cleave) });
  if (!rolled) return cancelled;
  // the arrow it shot or the axe it threw, to give back when it's undone
  const spentId = rolled.output?.options?.ammunition || (String(rolled.mode ?? "").startsWith("thrown") ? item.id : "");
  const used = spentId && carried.has(spentId) ? carried.get(spentId) - number(actor.items.get(spentId)?.system?.quantity, carried.get(spentId)) : 0;
  return { success: true, ...rolled, usage, ran: run, ...(used > 0 ? { record: { ammunition: { id: spentId, count: used } } } : {}) };
}

/** Roll an activity's attack against one creature, with the composer's choices, linked to the card it was used from. */
export async function rollAttackWith(actor, { item, activity }, { selections = {}, targetToken = null, usage = null, offhand = false, cleave = false } = {}) {
  const target = targetDescriptor(targetToken);
  const mode = item?.type === "weapon" ? attackMode(item, activity, selections, { offhand }) : null;
  const config = {
    ...rollChoices(selections), ...(mode ? { attackMode: mode } : {}), ...(selections.ability ? { ability: selections.ability } : {}),
    ...(selections.ammo !== undefined && selections.ammo !== "" ? { ammunition: selections.ammo } : {}), ...(selections.mastery ? { mastery: selections.mastery } : {}),
    ...(target && target.ac !== null ? { target: target.ac } : {})
  };
  const rolls = await activity.rollAttack(config, { ...QUIET }, { ...messageMode(selections), data: { system: { ...(usage?.id ? { origin: usage.id } : {}), targets: target ? [target] : [] } } });
  const roll = rolls?.[0] ?? null;
  // Cleave's second creature takes the weapon's damage without the modifier, which dnd5e does for the off-hand
  return roll ? { output: roll, message: roll.parent ?? null, mode: cleave ? "offhand" : mode, offhand } : null;
}

/* ---------- features, spells and items ---------- */

/** dnd5e's usage options for an activity, from the composer: the slot, whether the area is placed already. */
function usageOptions(action, selections, { placed = false } = {}) {
  const option = action.kind === "spell" ? chosenCastOption(action, selections) : null;
  return {
    subsequentActions: false,
    ...(placed ? { create: { measuredTemplate: false } } : {}),
    ...(option?.key ? { spell: { slot: option.key }, scaling: Math.max(0, option.level - number(action.rank)) } : {}),
    ...(action.kind !== "spell" && number(selections.amount) > 1 ? { scaling: Math.trunc(number(selections.amount)) - 1 } : {})
  };
}

async function runActivity(actor, action, { selections, targetToken, placed = false }) {
  const found = findActivity(actor, action, selections);
  if (!found) return { ...cancelled, reason: L("ARCHUD.ActionHud.DnD.Gone", "That is no longer on the sheet.") };
  const { item, activity } = found;
  const option = action.kind === "spell" ? chosenCastOption(action, selections) : null;
  if (option && !option.usable) return { ...cancelled, reason: L("ARCHUD.ActionHud.DnD.NoSlots", "No spell slots left") };
  const usage = await activity.use(usageOptions(action, selections, { placed: Boolean(placed) }), { ...QUIET }, {});
  if (!usage) return cancelled;
  const regions = list(usage.templates).map(region => region?.id).filter(Boolean);
  const does = resolved(activity);
  const out = { success: true, output: usage.message ?? item, message: usage.message ?? null, usage, item, activity: does, level: option?.level ?? null, regions };
  // an attack roll follows by itself, as it does from dnd5e's sheet
  if (kindOf(does) === "attack") {
    const live = activityAt(actor, action, selections) ?? does;
    const rolled = await rollAttackWith(actor, { item, activity: live }, { selections, targetToken, usage: usage.message });
    if (rolled) Object.assign(out, { attackRoll: rolled.output, attackMessage: rolled.message });
  } else if (kindOf(does) === "utility" && does.roll?.formula && !does.roll?.prompt) {
    try { await does.rollFormula({}, { ...QUIET }, {}); } catch (error) { console.warn(`${MODULE_ID} | ${item.name}: couldn't roll its formula`, error); }
  }
  return out;
}

/** An activity as it is at the chosen level or amount (a Fireball from a 5th-level slot rolls 10d6), a Forward as what it runs. */
export function activityAt(actor, action, selections = {}) {
  const found = findActivity(actor, action, selections);
  if (!found) return null;
  const { item, activity } = found;
  const option = action.kind === "spell" ? chosenCastOption(action, selections) : null;
  const scaling = option ? Math.max(0, number(option.level) - number(action.rank)) : Math.max(0, Math.trunc(number(selections.amount)) - 1);
  try { return resolved(scaledActivity(activity, scaling)); } catch (error) {
    console.warn(`${MODULE_ID} | Couldn't read ${item.name} scaled by ${scaling}`, error);
    return resolved(activity);
  }
}

/* ---------- the actions anyone can take ---------- */

/** The skills a standard action can roll, with the creature's modifiers. */
export function skillOptions(actor, action) {
  return (action?.statistics ?? []).map(slug => {
    const skill = actor?.system?.skills?.[slug];
    const mod = Number(skill?.total);
    return { slug, label: L(globalThis.CONFIG?.DND5E?.skills?.[slug]?.label ?? "", slug), mod: Number.isFinite(mod) ? mod : null, suggested: false };
  }).filter(option => option.mod !== null);
}
/** The same, with the skill that covers the target's kind marked for Study (a world setting, since it hints at what the creature is). */
export function statisticOptions(actor, action, target = null) {
  const known = action?.actionSlug === "study" && target && setting("recallSuggest", false) ? studySkill(target) : "";
  return skillOptions(actor, action).map(option => (option.slug === known ? { ...option, suggested: true } : option));
}
/** The skill used when none is picked: the best. */
export function defaultStatistic(options) {
  const best = entries => [...entries].sort((a, b) => (Number(b.mod) || 0) - (Number(a.mod) || 0))[0];
  return best(options.filter(option => option.suggested)) ?? best(options) ?? null;
}

/** The DC to escape a grapple or resist an unarmed strike's shove or grapple: 8 + Strength (or Dexterity for a monk) + proficiency. */
export function unarmedDC(actor) {
  const abilities = actor?.system?.abilities ?? {};
  const monk = list(actor?.items).some(item => (item.system?.identifier ?? "") === "martial-arts");
  const mod = Math.max(number(abilities.str?.mod), monk ? number(abilities.dex?.mod) : -99);
  return 8 + mod + number(actor?.system?.attributes?.prof);
}

const escapeText = text => String(text ?? "").replace(/[&<>"]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" })[char]);

/** Say in chat what a standard action was, linked to the system's rules page. */
async function announce(actor, action, { note = "", save = null, tokens = [] } = {}) {
  const Message = globalThis.ChatMessage?.implementation ?? globalThis.ChatMessage;
  if (!Message?.create) return null;
  const page = rulePage(action.ruleKey);
  const name = page ? `@UUID[${page}]{${escapeText(action.name)}}` : escapeText(action.name);
  const roll = save ? `<p>[[/save ability=${save.abilities.join("|")} dc=${save.dc}]]</p>` : "";
  const content = `<p><strong>${name}</strong>${note ? ` · ${escapeText(note)}` : ""}</p>${roll}`;
  const asked = save ? saveNote({ ...save, name: action.name }, tokens) : null;
  return Message.create({ speaker: Message.getSpeaker?.({ actor }), content, flags: { [MODULE_ID]: { standard: action.actionSlug, ...(asked ? { save: asked } : {}) } } });
}

async function toggleStatus(actor, status, active) {
  if (!status || typeof actor?.toggleStatusEffect !== "function" || hasCondition(actor, status) === active) return false;
  await actor.toggleStatusEffect(status, { active });
  return true;
}

async function runStandard(actor, action, { selections, targetToken, economy }) {
  const entry = standardAction(action.actionSlug);
  if (!entry) return { ...cancelled, reason: "That action isn't in this rules version." };
  const undo = { statuses: [] };
  const flip = async (status, active) => { if (await toggleStatus(actor, status, active)) undo.statuses.push({ status, active: !active }); };
  if (entry.stands) {
    await flip("prone", false);
    const message = await announce(actor, action);
    return { success: true, output: message ?? true, message, effects: { stood: economy ? standCost(economy) : 0 }, record: undo };
  }
  if (entry.save || entry.contest) return runGrab(actor, action, entry, { selections, targetToken, undo });
  if (action.effects?.dodge) await flip("dodging", true);
  if (entry.skills.length) {
    const options = statisticOptions(actor, action, targetToken?.actor ?? null);
    const skill = options.find(option => option.slug === selections.statistic)?.slug ?? defaultStatistic(options)?.slug;
    const dc = Number(selections.dc) || (entry.slug === "study" && targetToken?.actor ? studyDC(targetToken.actor) : entry.dc) || undefined;
    const rolls = await actor.rollSkill({ skill, ...(dc ? { target: dc } : {}), ...rollChoices(selections) }, { ...QUIET }, { ...messageMode(selections), data: { flags: { [MODULE_ID]: { standard: entry.slug, ...(entry.slug === "study" && targetToken ? { recall: { target: (targetToken.document ?? targetToken).uuid, dc: dc ?? null } } : {}) } } } });
    const roll = rolls?.[0] ?? null;
    if (!roll) return cancelled;
    if (entry.slug === "hide" && dc && roll.total >= dc) await flip("hiding", true);
    return { success: true, output: roll, message: roll.parent ?? null, check: { dc: dc ?? null }, record: undo };
  }
  const message = await announce(actor, action);
  return { success: true, output: message ?? true, message, record: undo };
}

/** Grapple and Shove: a save against the attacker's DC (2024), or Athletics against the target's check (2014). */
async function runGrab(actor, action, entry, { selections, targetToken, undo }) {
  if (entry.save) {
    const dc = unarmedDC(actor);
    const message = await announce(actor, action, { save: { abilities: entry.save.abilities, dc }, tokens: targetToken ? [targetToken] : [], note: selections.choice ? L(`ARCHUD.ActionHud.Standard.Choice.${selections.choice}`, "") : "" });
    return { success: true, output: message ?? true, message, usageId: message?.id ?? "", record: undo };
  }
  const rolls = await actor.rollSkill({ skill: entry.contest.roll, ...rollChoices(selections) }, { ...QUIET }, { ...messageMode(selections), data: { flags: { [MODULE_ID]: { standard: entry.slug } } } });
  const roll = rolls?.[0] ?? null;
  return roll ? { success: true, output: roll, message: roll.parent ?? null, check: { dc: null }, record: undo } : cancelled;
}

/** What it takes to know something about a creature: 10 + its Challenge Rating (the GM can set another in the composer). */
export function studyDC(target) {
  const cr = target?.system?.details?.cr;
  if (target?.type !== "npc" || cr === null || cr === undefined) return null;
  return 10 + Math.max(0, Math.ceil(number(cr)));
}

/* ---------- the rest ---------- */

async function runMacro(actor, action) {
  const macro = globalThis.game?.macros?.get?.(action.macroId);
  if (!macro) return { ...cancelled, reason: "That macro no longer exists." };
  return { success: true, output: await macro.execute({ actor, token: actor.getActiveTokens?.()[0] ?? null }) };
}

async function runProvided(actor, action, context) {
  if (typeof action.execute !== "function") return { ...cancelled, reason: `${action.name} has nothing to run.` };
  const output = await action.execute({ actor, ...context });
  return output === false || output == null ? cancelled : { success: true, output };
}

/** Command a companion: its action for the turn, and a line in chat saying so. */
async function runCommand(actor, action) {
  const companion = action.companion ?? globalThis.fromUuidSync?.(action.companionUuid) ?? null;
  if (!companion || !await commandCompanion(companion)) return { ...cancelled, reason: action.disabledReason || "That companion can't be commanded now." };
  const Message = globalThis.ChatMessage?.implementation ?? globalThis.ChatMessage;
  const message = Message?.create ? await Message.create({ speaker: Message.getSpeaker?.({ actor }), content: `<p>${escapeText(commandLine(actor, companion))}</p>`, flags: { [MODULE_ID]: { command: companion.uuid } } }) : null;
  return { success: true, output: companion, message, record: { command: companion.uuid } };
}

const RUNNERS = { command: runCommand, strike: runStrike, "item-action": runActivity, "system-action": runStandard, spell: runActivity, consumable: runActivity, macro: runMacro };

/** Look an action up again from live data so stale buttons can't run removed items. */
export async function findHudAction(actor, actionOrId) {
  const id = typeof actionOrId === "object" ? actionOrId?.id : actionOrId;
  if (!actor || !id) return null;
  return discoverHudActions(actor).find(action => action.id === id) ?? (typeof actionOrId === "object" ? actionOrId : null);
}

/** The effects using an action has now, with a pick made between several (Cunning Action: Dash, Disengage or Hide). */
export function chosenEffects(action, selections = {}) {
  const { oneOf, ...effects } = action?.effects ?? {};
  if (!oneOf?.length) return effects;
  const pick = oneOf.includes(selections.take) ? selections.take : oneOf[0];
  return { ...effects, [pick]: true };
}

/**
 * Use an action. `placed` says the area is dealt with: true for none, or the ids of the regions already placed for it
 * (they go when the action is undone); otherwise dnd5e asks where it goes. `fired` is the readied action this lets go,
 * which is readied again when it's undone.
 */
export async function executeHudAction(actor, actionOrId, { selections = {}, targetToken = [...(globalThis.game?.user?.targets ?? [])][0] ?? null, event = null, costOverride = null, placed = false, fired = null } = {}) {
  const found = await findHudAction(actor, actionOrId);
  if (!actor || !found) return { success: false, reason: "That action is no longer available." };
  const picks = selections ?? {};
  const action = found;
  const availability = evaluateActionAvailability({ actor, action, selections: picks, override: costOverride });
  if (!availability.available) {
    globalThis.ui?.notifications?.warn?.(availability.reason);
    return { success: false, reason: availability.reason, availability };
  }

  const economy = await ensureCombatEconomy(actor);
  const runner = RUNNERS[action.kind] ?? runProvided;
  const effects = chosenEffects(action, picks);
  let outcome;
  try {
    outcome = await asHud(() => runner(actor, action, { selections: picks, event, targetToken, economy, placed }));
    // Cunning Action's Hide, a monk's Patient Defense: what the action it takes does besides its cost
    if (outcome?.success && action.kind === "item-action") await followUse(actor, effects, outcome, picks);
  } catch (error) {
    console.error(`${MODULE_ID} | ${action.name} failed`, error);
    globalThis.ui?.notifications?.error?.(`${action.name} could not be completed.`);
    return { success: false, reason: error.message, error };
  }
  if (!outcome?.success) return outcome ?? cancelled;

  const option = action.kind === "spell" ? chosenCastOption(action, picks) : null;
  const ran = outcome.ran ?? action;
  const settled = economy && action.kind !== "macro" ? settle(economy, {
    actor, action: ran, selections: { ...picks, level: option?.level ?? 0, slotLevel: option?.slot ? option.level : 0 },
    cost: chosenCost(action, picks), effects: { ...effects, ...(outcome.effects ?? {}) }, enforce: false, override: costOverride
  }) : null;
  const cost = settled?.cost ?? action.cost;
  const attack = action.kind === "strike" || Boolean(outcome.attackRoll);
  if (settled) {
    const record = {
      ...actionUndoRecord(actor, { id: action.id, name: action.kind === "strike" ? L("ARCHUD.ActionHud.DnD.Attack", "Attack") : action.name }, economy),
      item: action.kind === "strike" ? action.name : "", img: action.img ?? "", partOf: settled.partOf,
      spent: { type: cost.type, count: ["action", "bonus", "reaction", "legendary"].includes(cost.type) ? Math.max(1, number(cost.actions, 1)) : 0 },
      attack, result: rollResult(outcome, Boolean(picks.secret)),
      messageId: outcome.message?.id ?? "", usageId: outcome.usage?.message?.id ?? outcome.usageId ?? "", activity: outcome.activity?.uuid ?? findActivity(actor, ran)?.activity?.uuid ?? "",
      origin: actor.items?.get?.(ran.itemId ?? "")?.uuid ?? ""
    };
    if (outcome.record) Object.assign(record, outcome.record);
    if (fired) record.fired = fired;
    if (outcome.usage?.effects?.length) record.effects = outcome.usage.effects.map(effect => effect?.uuid).filter(Boolean);
    const areas = [...(outcome.regions ?? []), ...(Array.isArray(placed) ? placed : [])];
    if (areas.length) record.regions = areas;
    try {
      await economy.combatant.update({ [`flags.${MODULE_ID}.economy`]: settled.next, ...appendUndoChanges(economy.combatant, record) });
    } catch (error) {
      console.warn(`${MODULE_ID} | ${action.name} completed, but the turn could not be updated`, error);
      globalThis.ui?.notifications?.warn?.(L("ARCHUD.ActionHud.DnD.NotCounted", "It went through, but the HUD couldn't update your turn."));
    }
  }
  if (action.kind !== "macro") await recordRecentAction(actor, action.id, picks);
  globalThis.game?.arcHud?.refresh?.(["self", "workspace", "economy", "target"]);
  return { success: true, output: outcome.output, message: outcome.message ?? null, usage: outcome.usage ?? null, outcome, action, cost, attack };
}

/** A feature that is another action besides (Cunning Action: Hide; Patient Defense: Dodge): the status or the roll it means. */
async function followUse(actor, effects, outcome, selections) {
  const undo = (outcome.record ??= {});
  undo.statuses ??= [];
  if (effects.dodge && await toggleStatus(actor, "dodging", true)) undo.statuses.push({ status: "dodging", active: false });
  if (effects.hide) {
    const dc = standardAction("hide")?.dc ?? undefined;
    const rolls = await actor.rollSkill?.({ skill: "ste", ...(dc ? { target: dc } : {}), ...rollChoices(selections) }, { ...QUIET }, messageMode(selections));
    const roll = rolls?.[0] ?? null;
    if (roll) Object.assign(outcome, { output: roll, check: { dc: dc ?? null } });
    if (roll && dc && roll.total >= dc && await toggleStatus(actor, "hiding", true)) undo.statuses.push({ status: "hiding", active: false });
  }
}

const chosenCost = (action, picks) => action?.choices?.find?.(entry => entry?.id && entry.id === picks?.activity)?.cost ?? action?.cost;

/** Whether an attack roll's result is this user's to know: the world's own setting for attack rolls. */
export const seesResult = () => Boolean(globalThis.game?.user?.isGM) || (globalThis.dnd5e?.settings?.attackRollVisibility ?? "all") !== "none";

/** What This turn shows for a step: a roll's result ("hit", "miss", a check that met its DC) and total. */
function rollResult(outcome, secret) {
  if (secret) return null;
  const roll = outcome?.attackRoll ?? (Number.isFinite(outcome?.output?.total) ? outcome.output : null);
  if (!roll) return null;
  const degree = seesResult() || outcome.check ? degreeOf(roll) : null;
  return { degree, total: number(roll.total) };
}

/** "cs" a critical hit, "s" a success, "f" a failure, "cf" a natural 1 on an attack; null when there was nothing to beat. */
export function degreeOf(roll) {
  if (!roll) return null;
  const attack = (roll.options?.rollType ?? "attack") === "attack" || roll.options?.criticalSuccess !== undefined && roll.options?.rollType === undefined;
  const target = Number(roll.options?.target);
  const known = Number.isFinite(target);
  if (attack && roll.isCritical) return "cs";
  if (attack && roll.isFumble) return "cf";
  if (!known) return null;
  return number(roll.total) >= target ? "s" : "f";
}

/** Exposed so macros and other modules can check before acting. */
export function hudEconomyEnforced() {
  return setting("enforceEconomy", true);
}

/** Spend the creature's reaction outside a roll, with an undo entry that gives it back. */
export async function spendHudReaction(actor, { name = "", img = "" } = {}) {
  const economy = await ensureCombatEconomy(actor);
  if (!economy) return false;
  const settled = settle(economy, { actor, action: { id: "", name, kind: "reaction" }, cost: { type: "reaction", actions: 1 }, enforce: false });
  const record = { ...actionUndoRecord(actor, { id: "", name }, economy), img, spent: { type: "reaction", count: 1 } };
  try {
    await economy.combatant.update({ [`flags.${MODULE_ID}.economy`]: settled.next, ...appendUndoChanges(economy.combatant, record) });
  } catch (error) {
    console.warn(`${MODULE_ID} | Couldn't spend the reaction for ${name}`, error);
    return false;
  }
  globalThis.game?.arcHud?.refresh?.(["self", "workspace", "economy"]);
  return true;
}
export { creditFor };
