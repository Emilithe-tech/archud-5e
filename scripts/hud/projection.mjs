/** Everything the HUD shows, read from the actor and the turn in one synchronous pass. */
import { commandActions, companionTurn, companionsFor, creatureSwitches } from "./companion-hud.mjs";
import { seatKey } from "./companions.mjs";
import { MODULE_ID, number } from "./constants.mjs";
import { cardAvailability, resolvedCost, spellWarning } from "./availability.mjs";
import { FAVORITE_FILTERS, HUD_TABS, HUD_TIMING_FILTERS, OPEN_SEARCH_TABS, allActions, hudKindOf, hudTabActions, isRecallKnowledgeAction, spellGroupOf, spellGroups } from "./catalog.mjs";
import { chatContext, chatLogTools, chatTicker, messageModesContext } from "./chat.mjs";
import { discoverHudActions } from "./discovery.mjs";
import { combatantForActor, creditFor, getCombatEconomy, isActiveCombatant } from "./economy.mjs";
import { getHeldActions } from "./held.mjs";
import { initiativeContext } from "./initiative.mjs";
import {
  abilityKeys, abilityLabel, abilityModifier, abilityShort, activeConditions, activityOfItem, actorLevel, armorClass, concentration, configLabel, creatureTypeLabel, crText,
  gridUnits, hitPoints, initiativeModifier, inspiration, legendary, partyFor, partyMembers, passivePerception, saveModifier, spellSlots, spellcasting
} from "./dnd5e.mjs";
import { getHudPreferences } from "./preferences.mjs";
import { damageText } from "./outcomes.mjs";
import { getTargetIntelPresentation, qualitativeHealth } from "./target-intel.mjs";
import { getHudUndoHistory } from "./undo.mjs";
import { creatureCount, isCreature } from "./creature.mjs";
import { attacksLeft, classLine, turnOrder } from "./party.mjs";
import { dyingContext, dyingState } from "./dying.mjs";

export const HOTKEY_CARDS = 10;
const CARD_MIN_WIDTH = 119; // The cards' width in the grid
const CARD_GAP = 7;
const CARD_ROWS = 2;

export function cardColumnsFor(width) {
  return Math.max(5, Math.min(14, Math.floor((Number(width) - 24 + CARD_GAP) / (CARD_MIN_WIDTH + CARD_GAP)) || 5));
}

const whole = value => Math.max(0, Math.round(number(value)));
const percent = (value, max) => max > 0 ? Math.max(0, Math.min(100, value / max * 100)) : 0;
const L = key => globalThis.game?.i18n?.localize?.(key) ?? key;
const F = (key, data) => globalThis.game?.i18n?.format?.(key, data) ?? key;
const P = key => `ARCHUD.ActionHud.DnD.${key}`;
const D = key => `ARCHUD.ActionHud.DnD.${key}`;
const signed = value => (number(value) >= 0 ? `+${number(value)}` : `−${Math.abs(number(value))}`);

export function actorToken(actor) {
  return combatantForActor(actor)?.token?.object ?? actor?.getActiveTokens?.()[0] ?? null;
}

const isStockArt = src => !src || String(src).startsWith("icons/svg/") || /mystery-man/i.test(String(src));
const firstArt = sources => sources.find(src => src && !isStockArt(src)) ?? sources.find(Boolean) ?? "";
const tokenArt = (actor, token) => (token?.document ?? token)?.texture?.src ?? actor?.prototypeToken?.texture?.src ?? "";

/** Large frames: the actor's portrait, then its token art. Real art always wins over Foundry's stand-in. */
export function actorArt(actor, token = null) {
  return firstArt([actor?.img, tokenArt(actor, token)]);
}

/** Small frames: the token's face first (it's cropped for a circle), then the portrait. */
export function actorFace(actor, token = null) {
  return firstArt([tokenArt(actor, token), actor?.img]);
}

export function tokenDistance(from, to) {
  if (!from?.center || !to?.center || !globalThis.canvas?.grid) return null;
  try {
    const distance = Number(globalThis.canvas.grid.measurePath([from.center, to.center]).distance);
    return Number.isFinite(distance) ? Math.round(distance) : null;
  } catch {
    return null;
  }
}

/* ---------- gauges ---------- */

function poolRow(key, label, pool, { extra = 0, extraKind = "", layer = false } = {}) {
  const value = whole(pool?.value), max = whole(pool?.max);
  return { key, label, layer, value, max, fill: percent(value, max), exact: true, extra: whole(extra), extraKind, extraPercent: percent(whole(extra), max), color: `var(--ah-c-${key})` };
}

/** The creature's own Hit Points: always exact. */
export function heroGauges(actor) {
  const hp = hitPoints(actor);
  const layers = [{ ...poolRow("health", "ARCHUD.ActionHud.Pools.health", hp, { layer: true, extra: hp.temp, extraKind: "temp" }), icon: "fa-solid fa-heart" }];
  return { layers, pools: [], resolve: null };
}

/* ---------- hero and party ---------- */

function conditionIcons(actor) {
  return activeConditions(actor).map(condition => ({ id: condition.id, name: condition.value ? `${condition.name} ${condition.value}` : condition.name, img: condition.img, stacks: condition.value > 1 ? condition.value : 0 }));
}

/** The saving throws to roll. */
function heroDefenses(actor) {
  const ac = armorClass(actor);
  const saves = abilityKeys(actor).map(key => {
    const value = saveModifier(actor, key);
    return { key, label: abilityShort(key), name: abilityLabel(key), value: value === null ? "—" : signed(value), proficient: number(actor?.system?.abilities?.[key]?.proficient) > 0 };
  });
  return { ac: ac === null ? "—" : String(ac), saves, more: saves.length > 6 };
}

/** Under the Hit Points: a caster's spell save DC and attack, passive Perception, and a legendary creature's resistances. */
function heroFigures(actor) {
  const casting = spellcasting(actor);
  const passive = passivePerception(actor);
  const init = initiativeModifier(actor);
  const resist = legendary(actor).resistances;
  return [
    casting ? { key: "dc", label: L(D("SpellDC")), value: String(casting.dc), tip: F(D("SpellDCTip"), { dc: casting.dc, attack: signed(casting.attack) }) } : null,
    casting ? { key: "attack", label: L(D("SpellAtk")), value: signed(casting.attack), tip: F(D("SpellDCTip"), { dc: casting.dc, attack: signed(casting.attack) }) } : null,
    resist ? { key: "resist", label: L(D("LegRes")), value: `${resist.value}/${resist.max}`, tip: L(D("LegResTip")), action: resist.value > 0 ? "legendaryResistance" : "" } : null,
    !casting && !resist && init !== null ? { key: "init", label: L(D("Init")), value: signed(init), tip: L(D("InitTip")) } : null,
    passive === null ? null : { key: "passive", label: L(D("Passive")), value: String(passive), tip: L(D("PassiveTip")) }
  ].filter(Boolean).slice(0, 3);
}

/** Spell slots by level as the sheet's pips: "1 ●●●○". Pact Magic's are marked. */
function heroSlots(actor) {
  return spellSlots(actor).filter(slot => slot.max > 0).map(slot => ({
    level: slot.level, pact: slot.pact, left: slot.value, max: slot.max, empty: slot.value <= 0,
    pips: Array.from({ length: Math.min(4, slot.max) }, (_, index) => ({ on: index < slot.value })), more: slot.max > 4 ? `${slot.value}/${slot.max}` : "",
    tip: F(D(slot.pact ? "OtherSlots" : "Slots"), { name: slot.name, level: slot.level, value: slot.value, max: slot.max })
  }));
}

/** What the creature is concentrating on, first among its conditions. */
function concentrationIcons(actor) {
  return concentration(actor).map(entry => ({ id: entry.id, name: F(D("Concentrating"), { name: entry.name }), img: entry.img, stacks: 0, conc: true }));
}

const speciesName = actor => String(actor?.system?.details?.race?.name ?? (typeof actor?.system?.details?.race === "string" ? actor.system.details.race : "") ?? "");

export function heroContext(actor) {
  const level = actorLevel(actor);
  const hero = inspiration(actor);
  const slots = heroSlots(actor);
  return {
    id: actor.id, name: actor.name, nameLong: String(actor.name ?? "").length > 14,
    art: actorArt(actor, actorToken(actor)),
    // "Elf Wizard 5"; a creature reads "CR 5 Dragon".
    subtitle: actor.type === "character" ? [speciesName(actor), classLine(actor)].filter(Boolean).join(" ") : [level === null ? "" : F(D("CR"), { cr: crText(level) }), creatureTypeLabel(actor)].filter(Boolean).join(" · "), level,
    conditions: [...concentrationIcons(actor), ...conditionIcons(actor)],
    gauges: heroGauges(actor), slots: slots.length ? slots : null, figures: heroFigures(actor),
    heroPips: hero ? [{ on: hero.value > 0 }] : null, inspired: Boolean(hero?.value),
    defenses: heroDefenses(actor)
  };
}

export function partyContext(actor, { open = false, pins = [], composerMemberId = "" } = {}) {
  const members = partyMembers(partyFor(actor)).filter(member => member.id !== actor.id).map(member => {
    const hp = hitPoints(member);
    const share = percent(hp.value, hp.max);
    const dying = dyingState(member);
    const down = hp.value <= 0, low = !down && share <= 25, hurt = !down && share < 50;
    const status = down ? (dying && !dying.stable && !dying.dead ? F(D("DeathSaves"), { failures: dying.failures, successes: dying.successes }) : L("ARCHUD.ActionHud.Party.Down")) : L(low ? "ARCHUD.ActionHud.Party.LinkedLow" : hurt ? "ARCHUD.ActionHud.Party.Degraded" : "ARCHUD.ActionHud.Party.Linked");
    const ac = armorClass(member);
    return {
      id: member.id, name: member.name, img: actorFace(member, member.getActiveTokens?.()[0]), fidelity: "exact", exact: true,
      bars: [{ key: "health", label: "ARCHUD.ActionHud.Pools.health", share: Math.round(share), height: Math.max(2, Math.round(share / 100 * 16)), known: true }],
      numbers: [{ key: "health", short: "ARCHUD.ActionHud.Pools.Short.health", value: `${hp.value}/${hp.max}` }, ...(ac === null ? [] : [{ key: "armor", short: "ARCHUD.ActionHud.Pools.Short.armor", value: ac }])],
      look: qualitativeHealth(hp).label, alert: hurt, down, statusTone: down || low ? "bad" : "",
      pinned: pins.includes(member.id), open: member.id === composerMemberId,
      status, tip: F("ARCHUD.ActionHud.Party.Tip", { name: member.name, status: `${status} · ${hp.value}/${hp.max} HP` })
    };
  });
  const ordered = [...members].sort((a, b) => (b.down - a.down) || (b.alert - a.alert));
  const pinned = ordered.filter(member => member.pinned);
  // The whole party in a list above the hero while open. Pinned members sit on top of the composer area.
  const row = member => ({ ...member, hp: member.numbers[0]?.value ?? "", share: member.bars[0]?.share ?? 0 });
  const list = open ? ordered.map(row) : [];
  return { open, count: members.length, members: ordered, list, pins: pinned.map(row), strip: [], pinned: pinned.length,
    stack: ordered.slice(0, 4), more: Math.max(0, ordered.length - 4), alerts: members.filter(member => member.alert || member.down).length };
}

/* ---------- cards ---------- */

/** "icons/x.webp" → "/icons/x.webp" (with Foundry's route prefix), so CSS custom properties find it. */
export function rootedUrl(src) {
  const value = String(src ?? "");
  if (!value || /^(?:[a-z]+:|\/)/i.test(value)) return value;
  return globalThis.foundry?.utils?.getRoute?.(value) ?? `/${value}`;
}

const KIND_ICONS = Object.freeze({
  weapon: "fa-solid fa-hand-fist", magic: "fa-solid fa-wand-magic-sparkles", skill: "fa-solid fa-dice-d20", consumable: "fa-solid fa-flask",
  ability: "fa-solid fa-medal", reaction: "fa-solid fa-rotate-left", macro: "fa-solid fa-terminal", action: "fa-solid fa-person-walking"
});

/** What an action takes of the turn, as its glyph: the action, the bonus action, the reaction, legendary actions, nothing; a time for what takes minutes. */
export function costOf(action, selections = {}, { actor = null, economy = null } = {}) {
  const cost = resolvedCost(action, selections, { actor, economy });
  switch (cost?.type) {
    case "action": return { actions: true, count: 1 };
    case "bonus": return { bonus: true, count: 1 };
    case "reaction": return { reaction: true, count: 1 };
    case "legendary": return { legendary: true, count: Math.max(1, number(cost.actions, 1)) };
    case "lair": return { lair: true, count: 0 };
    case "long": return { time: true, text: String(cost.label ?? ""), count: 0 };
    case "passive": return {};
    default: return { free: true, count: 0, part: Boolean(cost?.part) };
  }
}
export const costTip = cost => (cost?.actions ? L(D("Cost.action")) : cost?.bonus ? L(D("Cost.bonus")) : cost?.reaction ? L(D("Cost.reaction")) : cost?.legendary ? F(D("Cost.legendary"), { count: cost.count }) : cost?.lair ? L(D("Cost.lair")) : cost?.time ? cost.text : L(D("Cost.free")));

/** The activity a card stands for. */
export const activityOf = (actor, action) => activityOfItem(actor?.items?.get?.(action?.itemId), action?.activityId);

/** "1d8 + 4": an attack's damage, its types left to the composer. */
export function strikeDamage(actor, action) {
  if (action.addsItem) return String(1 + (abilityModifier(actor, "str") ?? 0));
  return damageText(activityOf(actor, action)).map(part => part.formula).filter(Boolean).join(" + ").replace(/\s*([+-])\s*/g, "$1");
}
export function strikeBonus(actor, action) {
  if (action.addsItem) return signed((abilityModifier(actor, "str") ?? 0) + number(actor?.system?.attributes?.prof));
  return String(activityOf(actor, action)?.labels?.toHit ?? "").replace(/\s+/g, "").replace(/^-/, "−");
}

function cardDetail(actor, action) {
  if (action.kind === "strike") return action.ready ? { icon: "", text: strikeBonus(actor, action) } : { icon: "fa-regular fa-hand", text: "" };
  if (action.kind === "spell") {
    const usable = action.castOptions?.find(option => option.usable) ?? action.castOptions?.[0];
    if (action.isCantrip) return null;
    if (usable?.uses) return { icon: "", text: F(P("Uses"), { value: usable.uses.value, max: usable.uses.max }) };
    return null;
  }
  if (action.frequency?.max) {
    const recharge = action.frequency.recharge;
    if (recharge && action.frequency.value <= 0) return { icon: "fa-solid fa-rotate", text: recharge };
    return { icon: recharge ? "fa-solid fa-rotate" : "fa-solid fa-hourglass-half", text: recharge || F(P("Uses"), { value: action.frequency.value, max: action.frequency.max }) };
  }
  if (action.kind === "consumable" && action.quantity > 1) return { icon: "", text: F(P("Quantity"), { count: action.quantity }) };
  if (action.kind === "system-action" && action.statistics?.length === 1) {
    const total = actor?.system?.skills?.[action.statistics[0]]?.total;
    if (Number.isFinite(Number(total))) return { icon: "", text: signed(total) };
  }
  return null;
}

/** A spell card's band names its group: Cantrip, Level 2. */
function spellBand(action) {
  const group = spellGroupOf(action);
  if (group === "cantrip") return L(P("Cantrip"));
  return F(P("Rank"), { rank: group.slice(5) });
}

/** The credit an action would be paid from now: the Attack action's next attack, a Multiattack's claw. */
export function paidBy(economy, action) {
  if (!economy?.active || !["action", "bonus"].includes(action?.cost?.type)) return null;
  return creditFor(economy, action)?.credit ?? null;
}

export function cardView(actor, action, index, economy) {
  const kind = hudKindOf(action);
  const owner = action.ownerActor ?? actor;
  const turn = action.ownerActor ? getCombatEconomy(owner) : economy;
  const availability = cardAvailability({ actor: owner, action });
  const warning = availability.available ? spellWarning(turn, action) : "";
  const img = action.img && !String(action.img).startsWith("icons/svg/") ? action.img : "";
  const view = {
    id: action.id, name: action.name, img, icon: action.icon ?? KIND_ICONS[kind],
    kind, kindLabel: action.whose ? action.whose : action.kind === "spell" ? spellBand(action) : `ARCHUD.ActionHud.Kinds.${kind}`, hotkey: "", cost: costOf(action, {}, { actor: owner, economy: turn }), detail: cardDetail(owner, action),
    disabled: (!availability.available || Boolean(warning)) && kind !== "macro", reason: availability.available ? warning : availability.reason, pinned: false,
    concentration: Boolean(action.concentration), ritual: Boolean(action.ritual)
  };
  // Already paid for: the Attack action's next attack, what a Multiattack holds.
  const credit = paidBy(turn, action);
  if (credit && availability.available) {
    view.partOf = credit.name;
    if (!view.reason) view.reason = credit.max ? F(D("PartOf"), { name: credit.name, left: credit.left, max: credit.max }) : credit.name;
  }
  // Attacks are art-forward tiles with the attack bonus and the damage.
  if (action.kind === "strike" && action.ready) {
    view.art = true;
    view.bonus = view.detail?.text ?? "";
    view.mapStep = strikeDamage(owner, action);
    view.detail = null;
  }
  // The system's own line drawings (Dash, Dodge, Hide) are tinted, not cropped like a photo.
  view.genericIcon = /^icons\/svg\//i.test(img);
  view.svgIcon = /\.svg$/i.test(img) && !view.genericIcon;
  // A url() in a custom property resolves against the stylesheet that reads it (styles/), not the page: make it rooted.
  view.artUrl = rootedUrl(view.img ?? img);
  // A spell's slots or uses as pips.
  const uses = action.kind === "spell" && !action.isCantrip ? (action.castOptions?.find(option => option.usable) ?? action.castOptions?.[0])?.uses : null;
  if (uses && whole(uses.max) > 0 && whole(uses.max) <= 6) view.slots = Array.from({ length: whole(uses.max) }, (_, index) => ({ on: index < whole(uses.value) }));
  return view;
}

/** Pages of cards. A strike tile stands two rows tall, so it fills two of a page's cells. */
function pageOf(list, state = {}) {
  const columns = Math.max(5, number(state.columns, 5));
  const size = columns * CARD_ROWS;
  const pages = [];
  let current = [], used = 0;
  for (const card of list) {
    const weight = card?.art ? CARD_ROWS : 1;
    if (used + weight > size && current.length) {
      pages.push(current);
      current = [];
      used = 0;
    }
    current.push(card);
    used += weight;
  }
  if (current.length || !pages.length) pages.push(current);
  const page = Math.max(0, Math.min(pages.length - 1, number(state.page)));
  return { cards: pages[page], total: list.length, page, pages: pages.length, paged: pages.length > 1, columns,
    pageLabel: F("ARCHUD.ActionHud.Cards.Page", { page: page + 1, pages: pages.length }), empty: !list.length,
    // A scrollbar beside the cards; the thumb is this page's share of the list.
    pageTip: F("ARCHUD.ActionHud.Cards.PageOf", { page: page + 1, pages: pages.length }),
    pageList: pages.map((_, index) => ({ index, on: index === page, label: F("ARCHUD.ActionHud.Cards.PageOf", { page: index + 1, pages: pages.length }) })),
    lastPage: page >= pages.length - 1,
    thumb: { top: Math.round(page / pages.length * 1000) / 10, height: Math.round(1000 / pages.length) / 10 } };
}

/* --------- the Proficiencies tab: skills, ability checks, saves and tools to roll ---------- */

const RANK_COLOURS = Object.freeze(["#424242", "#171f69", "#3c005e", "#664400"]);
const RANK_KEYS = Object.freeze(["none", "half", "proficient", "expertise"]);
const rankOf = multiplier => (number(multiplier) >= 2 ? 3 : number(multiplier) >= 1 ? 2 : number(multiplier) > 0 ? 1 : 0);
export const PROF_FILTERS = Object.freeze(["all", "skill", "ability", "save", "tool"]);

/** Every check it can roll: skills A to Z, then the ability checks, the saving throws and the tools it knows. */
export function proficiencyChecks(actor) {
  const system = actor?.system ?? {};
  const row = (group, key, name, rank, mod) => ({ slug: `${group}:${key}`, group, key, name, rank, mod: Number.isFinite(Number(mod)) && mod !== null && mod !== undefined ? Number(mod) : null });
  const skills = Object.entries(system.skills ?? {}).map(([key, skill]) => row("skill", key, configLabel("skills", key) || key, rankOf(skill?.value ?? skill?.prof?.multiplier), skill?.total ?? skill?.mod)).sort((a, b) => a.name.localeCompare(b.name));
  const abilities = abilityKeys(actor).map(key => row("ability", key, abilityLabel(key), 0, abilityModifier(actor, key)));
  const saves = abilityKeys(actor).map(key => row("save", key, F(D("SaveOf"), { ability: abilityLabel(key) }), rankOf(system.abilities[key]?.proficient), saveModifier(actor, key)));
  const toolName = key => { try { return globalThis.dnd5e?.documents?.Trait?.keyLabel?.(key, { trait: "tool" }) || key; } catch { return key; } };
  const tools = Object.entries(system.tools ?? {}).map(([key, tool]) => row("tool", key, toolName(key), rankOf(tool?.value ?? tool?.prof?.multiplier), tool?.total ?? tool?.mod)).sort((a, b) => a.name.localeCompare(b.name));
  return [...skills, ...abilities, ...saves, ...tools].filter(check => check.mod !== null);
}

const PROF_ICONS = Object.freeze({ skill: "fa-solid fa-dice-d20", ability: "fa-solid fa-hand-fist", save: "fa-solid fa-shield-heart", tool: "fa-solid fa-screwdriver-wrench" });

function proficiencyCards(actor, state) {
  const filter = PROF_FILTERS.includes(state.profFilter) ? state.profFilter : "all";
  const query = state.searchOpen ? String(state.query ?? "").toLowerCase() : "";
  return proficiencyChecks(actor).filter(check => (filter === "all" || filter === check.group) && (!query || check.name.toLowerCase().includes(query))).map(check => {
    const rankLabel = check.group === "ability" ? L(D("Ability")) : L(D(`Prof.${RANK_KEYS[check.rank]}`));
    return {
      id: `check:${check.slug}`, check: check.slug, name: check.name, kind: "check", rank: check.rank, dc: RANK_COLOURS[check.rank],
      kindLabel: rankLabel, icon: PROF_ICONS[check.group], hotkey: "", cost: {},
      detail: { icon: "", text: signed(check.mod) }, reason: F("ARCHUD.ActionHud.DnD.RollCheckTip", { name: check.name, rank: rankLabel.toLowerCase() })
    };
  });
}

export function cardsContext(actor, actions, state, preferences, economy) {
  const tab = HUD_TABS.some(entry => entry.id === state.tab) ? state.tab : "favorites";
  if (tab === "proficiencies") {
    const page = pageOf(proficiencyCards(actor, state), state);
    page.cards = page.cards.map((view, index) => ({ ...view, hotkey: index < HOTKEY_CARDS ? (index + 1) % 10 : "" }));
    return page;
  }
  if (tab === "saved") {
    const saved = preferences.saved.map((entry, index) => ({
      id: entry.id, saved: true, name: entry.name || F("ARCHUD.ActionHud.Saved.Unnamed", { count: entry.steps.length }),
      icon: "fa-solid fa-bookmark", kind: "saved", kindLabel: "ARCHUD.ActionHud.Kinds.saved", hotkey: index < HOTKEY_CARDS ? (index + 1) % 10 : "",
      cost: {},
      detail: { icon: "", text: F("ARCHUD.ActionHud.Saved.Steps", { count: entry.steps.length }) }
    }));
    return pageOf(saved, state);
  }
  const spellRank = spellGroups(actions).includes(state.spellRank) ? state.spellRank : "all";
  // Items, Macros: no Action / Bonus action / Reaction filter, the search always open.
  const open = OPEN_SEARCH_TABS.includes(tab);
  const favorite = FAVORITE_FILTERS.includes(state.favFilter) ? state.favFilter : FAVORITE_FILTERS[0];
  const listed = hudTabActions(actions, { tab, timing: open ? "all" : state.timing, favorite, spellRank, query: state.searchOpen || open ? state.query : "", pins: preferences.pins, recent: preferences.recent });
  let views = listed.map(action => {
    try {
      return { ...cardView(actor, action, 0, economy), pinned: preferences.pins.includes(action.id) };
    } catch (error) {
      console.warn(`${MODULE_ID} | The Action HUD couldn't read ${action.name}`, error);
      return { id: action.id, name: action.name, icon: KIND_ICONS.action, kind: "action", kindLabel: "ARCHUD.ActionHud.Kinds.action", hotkey: "",
        cost: { free: true, count: 0 }, detail: null, disabled: true, reason: L("ARCHUD.ActionHud.Cards.Unreadable") };
    }
  });
  // What you can do right now comes first. Favorites keep the order you pinned them in; spells stay grouped by rank.
  if (!["favorites", "spells"].includes(tab)) views = [...views.filter(view => !view.disabled), ...views.filter(view => view.disabled)];
  // Attacks already paid for come first, on every tab that lists them.
  views = [...views.filter(view => view.partOf && !view.disabled), ...views.filter(view => !view.partOf || view.disabled)];
  const page = pageOf(views, state);
  page.cards = page.cards.map((view, index) => ({ ...view, hotkey: index < HOTKEY_CARDS ? (index + 1) % 10 : "" }));
  if (tab === "favorites" && !(state.searchOpen && state.query)) page.emptyText = L(`ARCHUD.ActionHud.Favorites.${favorite}None`);
  return page;
}

/* ---------- turn, economy, rail ---------- */

export function turnContext(actor) {
  const combat = globalThis.game?.combat;
  const combatant = combatantForActor(actor, combat);
  const inCombat = Boolean(combat && combatant);
  const yours = Boolean(inCombat && combat.started && isActiveCombatant(combatant, combat));
  const control = Boolean(inCombat && (globalThis.game?.user?.isGM || combatant.isOwner));
  const state = !inCombat ? "out" : yours ? "yours" : "waiting";
  // A companion acts in its master's turn; only the master ends it. Where End Turn is, it has Command or Back.
  const companion = combatant?.isSeat ? companionTurn(actor, { combat }) : null;
  const label = companion && yours ? companion.whose : `ARCHUD.ActionHud.Turn.${state}`;
  return { state, inCombat, label, tooltip: "", canEnd: yours && control && !companion, canUndo: false, yours, companion };
}

/** The movement ruler: one box per square, two per box past 18, filled while still to spend. */
export function movementTrack(economy, unit = gridUnits().step) {
  const step = Math.max(0.1, unit);
  const maximum = Math.max(0, number(economy?.movementMax));
  const remaining = Math.min(maximum, Math.max(0, number(economy?.movement)));
  const units = Math.max(1, Math.ceil(maximum / step));
  const used = maximum ? Math.max(0, units - Math.ceil(remaining / step)) : units;
  const perBox = Math.max(1, Math.ceil(units / 18));
  const boxes = Array.from({ length: Math.ceil(units / perBox) }, (_, index) => {
    const first = index * perBox;
    const capacity = Math.min(perBox, units - first);
    return { filled: Math.min(capacity, Math.max(0, used - first)) < capacity };
  });
  const tidy = value => Math.round(value * 10) / 10;
  return { boxes, remaining: tidy(remaining), maximum: tidy(maximum), over: tidy(number(economy?.over)), speed: tidy(number(economy?.speed)), dash: number(economy?.dash), unit: gridUnits().unit };
}

const token = (key, cls, left, max) => ({
  key, cls, left, max, spent: left <= 0, many: left > 1, label: L(D(`Turn.${key}`)),
  tip: max > 1 || left > 1 ? F(D("Turn.TipMany"), { name: L(D(`Cost.${key}`)), left, max: Math.max(left, max) }) : L(D(`Turn.${left > 0 ? "Has" : "Spent"}.${key}`))
});

/** The turn in the rail: action, bonus action, reaction, the movement left, and a creature's legendary actions. */
export function economyContext(actor) {
  const economy = getCombatEconomy(actor);
  if (!economy) return null;
  const lead = legendary(actor).actions;
  const movement = movementTrack(economy);
  const notes = (economy.notes ?? []).join(" · ");
  return {
    tokens: [
      token("action", "", economy.actions, economy.limits.actions),
      token("bonus", "bn", economy.bonus, economy.limits.bonus),
      token("reaction", "rx", economy.reactions, economy.limits.reactions)
    ],
    legendary: lead ? { left: lead.value, max: lead.max, pips: Array.from({ length: lead.max }, (_, index) => ({ on: index < lead.value })), tip: F(D("Turn.Legendary"), { left: lead.value, max: lead.max }) } : null,
    movement: { ...movement, tip: movement.over > 0 ? F(D("Turn.MoveOver"), { over: movement.over, unit: movement.unit }) : F(D(movement.dash ? "Turn.MoveDash" : "Turn.Move"), { left: movement.remaining, max: movement.maximum, unit: movement.unit }) },
    attacks: attacksLeft(economy), dodge: economy.dodge, disengage: economy.disengage, notes
  };
}

export function tabsContext(actions, state, preferences) {
  // A creature's first tab is All instead of Favorites.
  if (isCreature(state.actor)) {
    return [{ id: "all", icon: "fa-solid fa-layer-group", label: "ARCHUD.ActionHud.Tabs.all", count: creatureCount(state.actor), active: state.tab === "all", empty: !creatureCount(state.actor), end: false, first: true },
      ...tabsFor(actions, state, preferences).filter(tab => tab.id !== "favorites")];
  }
  // …and a character's too: everything it can do in one place, Favorites right after it.
  const count = allActions(actions).length;
  return [{ id: "all", icon: "fa-solid fa-layer-group", label: "ARCHUD.ActionHud.Tabs.all", count, active: state.tab === "all", empty: !count, end: false, first: true },
    ...tabsFor(actions, state, preferences)];
}

function tabsFor(actions, state, preferences) {
  return HUD_TABS.map(tab => {
    const count = tab.id === "saved" ? preferences.saved.length : tab.id === "proficiencies" ? proficiencyChecks(state.actor).length
      : hudTabActions(actions, { tab: tab.id, timing: "all", pins: preferences.pins, recent: preferences.recent }).length;
    const empty = !count && !(tab.id === "favorites" && hudTabActions(actions, { tab: tab.id, favorite: "recent", recent: preferences.recent }).length);
    return { id: tab.id, icon: tab.icon, label: `ARCHUD.ActionHud.Tabs.${tab.id}`, count, active: tab.id === state.tab, empty, end: tab.id === "macros" };
  }).filter(tab => tab.id !== "companions" || tab.count);
}

const TIMING_MARKS = Object.freeze({ actions: { cost: { actions: true } }, bonus: { cost: { bonus: true } }, reactions: { cost: { reaction: true } }, free: { cost: { free: true } } });

export function timingContext(state, actions = []) {
  if (state.tab === "proficiencies") {
    const current = PROF_FILTERS.includes(state.profFilter) ? state.profFilter : "all";
    const has = new Set(proficiencyChecks(state.actor).map(check => check.group));
    return PROF_FILTERS.filter(id => id === "all" || has.has(id)).map(id => ({ id, label: id === "all" ? "ARCHUD.ActionHud.Timing.all" : `ARCHUD.ActionHud.DnD.ProfFilter.${id}`, active: current === id, action: "setProfFilter" }));
  }
  if (state.tab === "spells") {
    const groups = spellGroups(actions);
    const current = groups.includes(state.spellRank) ? state.spellRank : "all";
    const label = group => group === "cantrip" ? L(P("Cantrips")) : F(D("LevelShort"), { level: group.slice(5) });
    return [{ id: "all", label: "ARCHUD.ActionHud.Timing.all", active: current === "all", action: "setSpellRank" },
      ...groups.map(group => ({ id: group, label: label(group), active: current === group, action: "setSpellRank" }))];
  }
  if (state.tab === "favorites") {  // Recent or Favorited instead of Action / Bonus action / Reaction.
    const current = FAVORITE_FILTERS.includes(state.favFilter) ? state.favFilter : FAVORITE_FILTERS[0];
    const icons = { recent: "fa-solid fa-clock-rotate-left", favorited: "fa-solid fa-star" };
    return FAVORITE_FILTERS.map(id => ({ id, label: `ARCHUD.ActionHud.Favorites.${id}`, active: current === id, action: "setFavFilter", icon: icons[id] }));
  }
  return HUD_TIMING_FILTERS.map(id => ({ id, label: `ARCHUD.ActionHud.Timing.${id}`, active: id === state.timing, ...(TIMING_MARKS[id] ?? {}) }));
}

/* ---------- target ---------- */

export function targetContext(actor, presentation, token) {
  if (!presentation?.selected) return { selected: false };
  const health = presentation.health ?? {};
  // An estimate's bar is split into the health bands and filled by whole bands; the bar can be off on its own.
  const segments = health.segments?.total ?? 0;
  const rows = health.visible ? [health.exact
    ? { key: "health", label: "ARCHUD.ActionHud.Pools.health", layer: true, exact: true, nobar: health.bar === false, value: health.value, max: health.max, fill: percent(health.value, health.max), extra: whole(health.temp), extraKind: "temp", extraPercent: percent(whole(health.temp), health.max), color: "var(--ah-c-health)" }
    : { key: "health", label: "ARCHUD.ActionHud.Pools.health", layer: true, exact: false, nobar: health.bar === false, segs: segments, state: health.state,
      fill: segments ? Math.round(100 * (health.segments.filled ?? 0) / segments) : health.percent, color: "var(--ah-c-health)" }] : [];
  const unknown = L(P("Unknown"));
  const stats = [
    { key: "ac", label: L(P("Saves.ac")), value: presentation.ac ?? unknown, known: presentation.ac !== null && presentation.ac !== undefined },
    ...(presentation.saves ?? []).map(save => ({ key: save.key, label: abilityShort(save.key), value: save.known ? signed(save.value) : unknown, known: save.known }))
  ];
  const iwr = (presentation.iwrRows ?? []).map(row => ({ key: row.key, label: L(P(`Iwr.${row.key}`)), known: row.known, text: row.known ? (row.entries.length ? row.entries.join(", ") : L(P("None"))) : unknown }));
  // The sidebar layout: the Armor Class and the saves, then the vulnerabilities, resistances and immunities as tags. Not known yet reads "?" as
  // it does in Intel; a dash read as "none" to a player.
  const defense = {
    ac: stats[0].known ? String(stats[0].value) : unknown,
    saves: stats.slice(1).map(stat => ({ label: abilityShort(stat.key), value: stat.known ? stat.value : unknown, unk: !stat.known }))
  };
  const tags = (presentation.iwrRows ?? []).map(row => ({ label: L(P(`Iwr.${row.key}`)), known: row.known, none: row.known && !row.entries.length, entries: row.known ? row.entries : [] }));
  const distance = tokenDistance(actorToken(actor), token);
  const units = gridUnits().unit;
  // A PC reads like the hero panel ("Fighter 1"); everything else by its Challenge Rating once it's known.
  const level = presentation.level === null || presentation.level === undefined ? "" : presentation.actor?.type === "character" ? classLine(presentation.actor) : F(D("CR"), { cr: crText(presentation.level) });
  return {
    selected: true, name: presentation.name, nameLong: String(presentation.name ?? "").length > 14, img: presentation.actor ? actorArt(presentation.actor, token) : presentation.img, rows, stats, iwr, defense, tags,
    subtitle: [level, distance === null ? "" : `${distance} ${units}`].filter(Boolean).join(" · "),
    distance, live: false, intelTip: F(P("IntelTip"), { mode: presentation.modeLabel ?? "" }),
    conditions: [...(presentation.actor ? concentrationIcons(presentation.actor) : []), ...(presentation.conditions ?? []).map(condition => ({ id: condition.id, name: condition.value ? `${condition.name} ${condition.value}` : condition.name, img: condition.img, stacks: condition.value > 1 ? condition.value : 0 }))],
    multiple: presentation.multiple, count: presentation.count
  };
}

/* ---------- everything the HUD shows ---------- */

/**
 * The actor's actions plus its companions' (tagged with the companion, so they run as that creature). Two summons of one
 * kind share their actor's id, so each one's cards go by its seat, and with several companions they say whose they are.
 */
export function hudActions(actor, { user = globalThis.game?.user } = {}) {
  const own = discoverHudActions(actor, { user });
  const others = companionsFor(actor);
  const companions = others.flatMap(companion => discoverHudActions(companion, { includeMacros: false })
    .map(action => ({ ...action, id: `${seatKey(companion)}:${action.id}`, baseId: action.id, whose: others.length > 1 ? companion.name : "", actorUuid: companion.uuid, ownerActor: companion, name: `${action.name}`, tags: [...action.tags, companion.name], category: companion.name })));
  return [...own, ...commandActions(actor), ...companions];
}

export function buildHudContext(actor, state = {}) {
  const user = globalThis.game?.user;
  const preferences = getHudPreferences(actor);
  const tokens = (state.targetTokens ?? [...(user?.targets ?? [])]).filter(Boolean);
  const token = tokens[0] ?? null;
  const presentation = { ...getTargetIntelPresentation(token, { viewerActor: actor, user }), count: tokens.length, multiple: tokens.length > 1 };
  const actions = hudActions(actor, { user });
  const rawEconomy = getCombatEconomy(actor);
  const economy = economyContext(actor);
  const held = getHeldActions(actor);
  const history = getHudUndoHistory(actor);
  const combatId = String(globalThis.game?.combat?.id ?? "");
  const planned = preferences.prepared.filter(entry => !entry.combatId || entry.combatId === combatId);
  const recall = actions.find(action => isRecallKnowledgeAction(action) && !action.actorUuid) ?? null;
  const turn = turnContext(actor);
  // At 0 Hit Points the death saves take the place of the saving throws.
  const hero = heroContext(actor);
  hero.dying = dyingContext(actor, { recovery: state.recovery ?? null, turn });
  hero.down = Boolean(hero.dying) || (hitPoints(actor).max > 0 && hitPoints(actor).value <= 0);
  return {
    actor, preferences, actions, token, tokens, target: token?.actor ?? null, presentation, economy, rawEconomy,
    hero,
    party: partyContext(actor, { open: state.partyOpen === true, pins: preferences.partyPins, composerMemberId: state.mid === "composer" && state.composer?.kind === "member" ? state.composer.memberId : "" }),
    turn,
    turnTab: turnOrder(actor, rawEconomy),
    tabs: tabsContext(actions, { ...state, actor }, preferences),
    activeTab: HUD_TABS.map(tab => ({ ...tab, label: `ARCHUD.ActionHud.Tabs.${tab.id}` })).find(tab => tab.id === state.tab) ?? { ...HUD_TABS[0], label: "ARCHUD.ActionHud.Tabs.favorites" },
    timing: OPEN_SEARCH_TABS.includes(state.tab) ? [] : timingContext(state, actions),
    cards: state.mid === "composer" ? null : cardsContext(actor, actions, state, preferences, rawEconomy),
    targetView: targetContext(actor, presentation, token),
    initiative: initiativeContext(actor, state),
    rtab: state.rtab === "chat" ? "chat" : "target",
    chat: state.rtab === "chat" ? chatContext(state) : null,
    ticker: state.rtab === "chat" ? null : chatTicker(state),
    unread: Math.max(0, number(state.unread)),
    messageModes: state.rtab === "chat" ? messageModesContext() : [],
    chatTools: state.rtab === "chat" ? chatLogTools() : null,
    counts: { held: held.length, plan: planned.length, history: history.length },
    switches: creatureSwitches(actor),
    held, planned, history,
    shortcuts: { recall: recall && presentation.selected && presentation.actor?.type === "npc" ? recall.id : "", scan: presentation.selected ? "target" : "" }
  };
}
