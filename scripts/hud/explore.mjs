/**
 * Out of combat: the exploration bar. A small bar at the screen's bottom left while no combat is running: the
 * character's portrait (name, class, Heroic Inspiration, conditions, HP, and Sheet · Party · Short Rest · Long Rest in
 * its plate), then Checks (initiative, ability checks, saving throws), Skills and Tools, each a menu of rolls, and Rest
 * with the Hit Dice left. Foundry's hotbar stays. Rolls and rests are dnd5e's own, as from the sheet.
 */
import { queuePlayerList, watchCover } from "./player-list.mjs";
import { MODULE_ID, number, setting } from "./constants.mjs";
import { combatantForActor } from "./economy.mjs";
import { classLine, memberConditions } from "./party.mjs";
import { abilityKeys, abilityLabel, abilityModifier, abilityShort, attributesOf, hitPoints, initiativeModifier, inspiration, passivePerception, partyFor, saveModifier } from "./dnd5e.mjs";
import { proficiencyChecks } from "./projection.mjs";
import { trimPortraits } from "./portraits.mjs";
import { applyCurrentTheme } from "./themes.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const L = key => globalThis.game?.i18n?.localize?.(key) ?? key;
const F = (key, data) => globalThis.game?.i18n?.format?.(key, data) ?? key;
const E = key => `ARCHUD.Explore.${key}`;
const D = key => `ARCHUD.ActionHud.DnD.${key}`;
const signed = value => (number(value) >= 0 ? `+${number(value)}` : `−${Math.abs(number(value))}`);
const RANK_KEYS = ["none", "half", "proficient", "expertise"];

export const TEMPLATE = `modules/${MODULE_ID}/templates/explore/bar.hbs`;
export const MENUS = ["checks", "skills", "tools", "rest"];

/** Whose bar it is: the token you control if it's yours, else your assigned character; a GM sees the token they select. */
export function exploreActor(user = globalThis.game?.user, controlled = globalThis.canvas?.tokens?.controlled ?? []) {
  const token = [...controlled].reverse().find(entry => entry?.actor && (user?.isGM || entry.actor.isOwner));
  const actor = token?.actor ?? (user?.isGM ? null : user?.character ?? null);
  return actor && ["character", "npc"].includes(actor.type) ? actor : null;
}

/** Shown while no combat runs (the combat HUD takes over once one starts or opens). */
export function exploreWanted(actor, { combat = globalThis.game?.combat, hudOpen = false } = {}) {
  if (!actor || setting("enabled", true) === false || !setting("exploreBar", true) || hudOpen) return false;
  return !(combat?.started || (combat && combatantForActor(actor, combat)));
}

/** Hit Dice left, of all the character has. */
export function hitDice(actor) {
  const hd = attributesOf(actor).hd;
  const max = number(hd?.max);
  return max > 0 ? { value: Math.max(0, number(hd.value, max - number(hd.spent))), max } : null;
}

function checkRows(actor) {
  const init = initiativeModifier(actor);
  const passive = passivePerception(actor);
  // with an encounter on the scene, rolling initiative adds the creature's token to it
  const canJoin = Boolean(globalThis.game?.combat) && typeof actor?.rollInitiative === "function";
  const rows = [
    { id: "initiative", label: L(E("Initiative")), value: init === null ? "—" : signed(init), sub: "", icon: "fa-dice-d20", roll: canJoin, tip: L(E(canJoin ? "InitiativeJoinTip" : "InitiativeTip")) },
    { id: "passive", label: L(D("PassiveTip")), value: String(passive ?? "—"), sub: "", icon: "fa-eye", roll: false, tip: L(D("PassiveTip")) }
  ];
  for (const key of abilityKeys(actor)) {
    const mod = abilityModifier(actor, key);
    if (mod !== null) rows.push({ id: `ability:${key}`, label: abilityLabel(key), value: signed(mod), sub: L(E("Check")), icon: "fa-dice-d20", roll: true });
  }
  for (const key of abilityKeys(actor)) {
    const mod = saveModifier(actor, key);
    if (mod !== null) rows.push({ id: `save:${key}`, label: `${abilityShort(key)} ${L(E("SaveWord"))}`, value: signed(mod), sub: number(actor.system?.abilities?.[key]?.proficient) > 0 ? L(D("Prof.proficient")) : "", icon: "fa-shield-heart", roll: true });
  }
  return rows.map(row => ({ ...row, tip: row.tip ?? F(E("RollTip"), { name: row.label }) }));
}

const rollRow = check => ({ slug: check.slug, label: check.name, mod: signed(check.mod), rank: check.rank, rankLabel: L(D(`Prof.${RANK_KEYS[check.rank]}`)), trained: check.rank > 0 });

/** Skills in two columns, read down the first, then the second, as the sheet lists them. */
function skillRows(actor) {
  const rows = proficiencyChecks(actor).filter(check => check.group === "skill").map(rollRow);
  const half = Math.ceil(rows.length / 2);
  return rows.slice(0, half).flatMap((row, index) => [row, rows[half + index]].filter(Boolean));
}

function toolRows(actor) {
  const party = globalThis.game?.actors?.party ?? partyFor(actor);
  const hp = hitPoints(actor);
  const canRest = typeof actor?.shortRest === "function" && actor.isOwner;
  return [
    { action: "exSheet", icon: "fa-file-lines", tip: L(E("Sheet")) },
    { action: "exParty", icon: "fa-users", tip: party ? L(E("Party")) : L(E("NoParty")), disabled: !party },
    { action: "exShort", icon: "fa-utensils", tip: L(E("ShortRest")), disabled: !canRest, due: canRest && hp.max > 0 && hp.value > 0 && hp.value <= hp.max / 2 },
    { action: "exLong", icon: "fa-campground", tip: L(E("LongRest")), disabled: !canRest }
  ];
}

/** Rest: this character's, and the whole party's for whoever may call it. */
function restRows(actor) {
  const party = globalThis.game?.actors?.party ?? null;
  const dice = hitDice(actor);
  const rows = [
    { id: "short", icon: "fa-utensils", label: L(E("ShortRest")), sub: dice ? F(E("HitDice"), dice) : "" },
    { id: "long", icon: "fa-campground", label: L(E("LongRest")), sub: "" }
  ];
  if (party?.isOwner && typeof party.shortRest === "function") {
    rows.push({ id: "party-short", icon: "fa-people-group", label: L(E("PartyShort")), sub: party.name ?? "" }, { id: "party-long", icon: "fa-people-group", label: L(E("PartyLong")), sub: party.name ?? "" });
  }
  return rows;
}

export function exploreContext(actor, state = {}) {
  if (!actor) return { actor: null };
  const hp = hitPoints(actor);
  const hero = inspiration(actor);
  const init = initiativeModifier(actor);
  const dice = hitDice(actor);
  const tools = proficiencyChecks(actor).filter(check => check.group === "tool");
  const menu = MENUS.includes(state.menu) && (state.menu !== "tools" || tools.length) ? state.menu : "";
  const titles = { checks: "Checks", skills: "Skills", tools: "Tools", rest: "Rest" };
  return {
    actor: true, menu, secret: Boolean(state.secret), rolls: Boolean(menu) && menu !== "rest", title: menu ? L(E(titles[menu])) : "",
    card: {
      name: actor.name, img: actor.img, sub: classLine(actor),
      hero: hero ? [{ on: hero.value > 0 }] : [], heroTip: L(D(hero?.value ? "Inspired" : "NotInspired")),
      hp: { value: hp.value, max: hp.max, temp: hp.temp, percent: hp.max ? Math.round(Math.max(0, Math.min(1, hp.value / hp.max)) * 100) : 0,
        tip: hp.temp ? F(E("HpTempTip"), { value: hp.value, max: hp.max, temp: hp.temp }) : F(E("HpTip"), { value: hp.value, max: hp.max }) },
      conditions: memberConditions(actor), down: hp.value <= 0
    },
    tools: toolRows(actor),
    kinds: [
      { id: "checks", icon: "fa-shield-halved", tip: L(E("Checks")), open: menu === "checks" },
      { id: "skills", icon: "fa-dice-d20", tip: L(E("Skills")), open: menu === "skills" },
      ...(tools.length ? [{ id: "tools", icon: "fa-screwdriver-wrench", tip: L(E("Tools")), open: menu === "tools" }] : [])
    ],
    activity: { icon: "fa-campground", caption: L(E("Rest")), name: dice ? F(E("HitDice"), dice) : L(E("Rest")), open: menu === "rest", initiative: init === null ? "" : signed(init), tip: L(E("RestTip")) },
    checks: menu === "checks" ? checkRows(actor) : [],
    skills: menu === "skills" ? skillRows(actor) : [],
    kit: menu === "tools" ? tools.map(rollRow) : [],
    rests: menu === "rest" ? restRows(actor) : []
  };
}
/** Alt for advantage, Ctrl for disadvantage; the menu's switch (or Shift) hides the roll from the players. */
const rollOptions = (event, secret) => [{ ...(event?.altKey ? { advantage: true } : {}), ...(event?.ctrlKey || event?.metaKey ? { disadvantage: true } : {}) }, secret || event?.shiftKey ? { rollMode: "blind" } : {}];

export class ArcExplore extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "archud-explore",
    tag: "section",
    classes: ["archud-explore"],
    window: { frame: false, positioned: false },
    actions: {
      exSheet: ArcExplore.#onSheet,
      exParty: ArcExplore.#onParty,
      exShort: ArcExplore.#onShort,
      exLong: ArcExplore.#onLong,
      exMenu: ArcExplore.#onMenu,
      exSecret: ArcExplore.#onSecret,
      exCheck: ArcExplore.#onCheck,
      exRest: ArcExplore.#onRest
    }
  };

  static PARTS = { bar: { template: TEMPLATE } };

  actor = null;
  state = { menu: "", secret: false };
  #outside = null;

  async _prepareContext() {
    return exploreContext(this.actor, this.state);
  }

  _onRender(context, options) {
    super._onRender(context, options);
    document.body?.classList.add("arc-explore-active");
    applyCurrentTheme(this.element, this.actor);
    this.syncScale();
    watchCover(this.element);
    queuePlayerList();
    trimPortraits(this.element);
    // a click anywhere else closes an open menu
    if (!this.#outside && globalThis.document?.addEventListener) {
      this.#outside = event => {
        if (!this.state.menu || !this.element || this.element.contains(event.target)) return;
        this.state.menu = "";
        this.render({ parts: ["bar"] });
      };
      document.addEventListener("pointerdown", this.#outside, true);
    }
  }

  async close(options = {}) {
    if (this.#outside) document.removeEventListener?.("pointerdown", this.#outside, true);
    this.#outside = null;
    document.body?.classList.remove("arc-explore-active");
    const result = await super.close({ animate: false, ...options });
    queuePlayerList();
    return result;
  }

  syncScale() {
    if (!this.element?.style) return;
    const chosen = String(setting("actionHudScale", "auto") ?? "auto");
    const fixed = Number(chosen);
    const fit = window.innerHeight / 1080;
    const scale = chosen !== "auto" && Number.isFinite(fixed) && fixed > 0 ? fixed : Math.round(Math.max(0.5, Math.min(2, Number.isFinite(fit) ? fit : 1)) * 100) / 100;
    this.element.style.setProperty("--ex-scale", String(scale));
  }

  /** Show, refresh or hide for whoever's bar it is now. */
  async sync({ hudOpen = false } = {}) {
    const actor = exploreActor();
    if (!exploreWanted(actor, { hudOpen })) return this.rendered ? this.close() : null;
    if (actor !== this.actor) this.state = { menu: "", secret: this.state.secret };
    this.actor = actor;
    return this.render({ force: true });
  }

  static #onSheet() { this.actor?.sheet?.render?.(true); }

  static #onParty() { (globalThis.game?.actors?.party ?? partyFor(this.actor))?.sheet?.render?.(true); }

  /** The actor's own rest, with dnd5e's dialog (the Hit Dice to spend). */
  static async #onShort() { await this.actor?.shortRest?.(); }

  static async #onLong() { await this.actor?.longRest?.(); }

  static async #onRest(event, target) {
    const party = globalThis.game?.actors?.party ?? null;
    this.state.menu = "";
    this.render({ parts: ["bar"] });
    switch (target.dataset.rest) {
      case "short": return this.actor?.shortRest?.();
      case "long": return this.actor?.longRest?.();
      case "party-short": return party?.shortRest?.();
      case "party-long": return party?.longRest?.();
      default: return undefined;
    }
  }

  static #onMenu(event, target) {
    const menu = target.dataset.menu;
    this.state.menu = this.state.menu === menu ? "" : menu;
    this.render({ parts: ["bar"] });
  }

  static #onSecret(event, target) {
    this.state.secret = target.dataset.secret === "1";
    this.render({ parts: ["bar"] });
  }

  /** Every roll of the menus: an ability check, a save, a skill or a tool, or initiative. */
  static async #onCheck(event, target) {
    const [group, key] = String(target.dataset.check ?? "").split(":");
    const [config, message] = rollOptions(event, this.state.secret);
    this.state.menu = "";
    this.render({ parts: ["bar"] });
    const quiet = { configure: false };
    switch (group) {
      case "initiative": return this.actor?.rollInitiative?.({ createCombatants: true });
      case "ability": return this.actor?.rollAbilityCheck?.({ ability: key, ...config }, quiet, message);
      case "save": return this.actor?.rollSavingThrow?.({ ability: key, ...config }, quiet, message);
      case "skill": return this.actor?.rollSkill?.({ skill: key, ...config }, quiet, message);
      case "tool": return this.actor?.rollToolCheck?.({ tool: key, ...config }, quiet, message);
      default: return undefined;
    }
  }
}

let bar = null;
let pending = 0;

/** Debounced: token control and actor updates arrive in bursts. */
export function syncExplore({ hudOpen } = {}) {
  if (!bar) return;
  globalThis.clearTimeout?.(pending);
  pending = globalThis.setTimeout?.(() => bar.sync({ hudOpen: hudOpen ?? Boolean(globalThis.game?.arcHud?.hud?.rendered) }), 30) ?? 0;
}

export function registerExploreBar() {
  bar ??= new ArcExplore();
  game.arcHud = { ...(game.arcHud ?? {}), explore: bar, syncExplore };
  Hooks.once("ready", () => syncExplore());
  for (const hook of ["canvasReady", "controlToken", "createCombat", "deleteCombat", "updateCombat", "createCombatant", "deleteCombatant", "updateUser"]) Hooks.on(hook, () => syncExplore());
  Hooks.on("renderArcHud", () => syncExplore({ hudOpen: true }));
  Hooks.on("closeArcHud", () => syncExplore({ hudOpen: false }));
  const ours = actor => Boolean(bar.rendered && actor && bar.actor && (actor.uuid ?? actor.id) === (bar.actor.uuid ?? bar.actor.id));
  Hooks.on("updateActor", actor => { if (ours(actor)) bar.render({ parts: ["bar"] }); });
  for (const hook of ["createItem", "updateItem", "deleteItem", "createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) Hooks.on(hook, item => { if (ours(item?.parent ?? item?.actor)) bar.render({ parts: ["bar"] }); });
  window.addEventListener?.("resize", () => bar?.syncScale());
}
