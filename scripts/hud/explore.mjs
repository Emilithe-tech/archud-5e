/**
 * Out of combat: the exploration bar. A small bar at the screen's bottom left while no combat is running: the
 * character's portrait (name, class, Heroic Inspiration, conditions, HP, and Sheet and Party in its plate), then Checks
 * (initiative, ability checks, saving throws), Skills and Tools, each a menu of rolls, and Rest with the Hit Dice left. Foundry's hotbar stays. Rolls and rests are dnd5e's own, as from the sheet.
 */
import { queuePlayerList, watchCover } from "./player-list.mjs";
import { MODULE_ID, number, setting } from "./constants.mjs";
import { combatantForActor } from "./economy.mjs";
import { classLine, memberConditions } from "./party.mjs";
import { abilityKeys, abilityLabel, abilityModifier, attributesOf, hitPoints, initiativeModifier, inspiration, passivePerception, partyFor, saveModifier } from "./dnd5e.mjs";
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

/** The Checks menu: initiative and passive Perception, then the ability checks and the saving throws under their own names. */
function checkGroups(actor) {
  const init = initiativeModifier(actor);
  const passive = passivePerception(actor);
  // with an encounter on the scene, rolling initiative adds the creature's token to it
  const canJoin = Boolean(globalThis.game?.combat) && typeof actor?.rollInitiative === "function";
  const rows = [
    { id: "initiative", label: L(E("Initiative")), value: init === null ? "—" : signed(init), sub: "", icon: "fa-dice-d20", roll: canJoin, tip: L(E(canJoin ? "InitiativeJoinTip" : "InitiativeTip")) },
    { id: "passive", label: L(D("PassiveTip")), value: String(passive ?? "—"), sub: "", icon: "fa-eye", roll: false, tip: L(D("PassiveTip")) }
  ];
  const rolls = (kind, modifier, more) => abilityKeys(actor).map(key => ({ key, mod: modifier(actor, key) })).filter(entry => entry.mod !== null)
    .map(({ key, mod }) => ({ id: `${kind}:${key}`, label: abilityLabel(key), value: signed(mod), roll: true, ...more(key) }));
  const checks = rolls("ability", abilityModifier, key => ({ sub: "", icon: "fa-dice-d20", tip: F(E("RollTip"), { name: `${abilityLabel(key)} ${L(E("Check"))}` }) }));
  const saves = rolls("save", saveModifier, key => ({
    sub: number(actor.system?.abilities?.[key]?.proficient) > 0 ? L(D("Prof.proficient")) : "", icon: "fa-shield-heart", tip: F(E("RollTip"), { name: `${abilityLabel(key)} ${L(E("SaveWord"))}` })
  }));
  return [{ id: "top", title: "", rows }, { id: "checks", title: L(E("AbilityChecks")), rows: checks }, { id: "saves", title: L(E("SavingThrows")), rows: saves }].filter(group => group.rows.length);
}

const rollRow = check => ({ slug: check.slug, label: check.name, mod: signed(check.mod), rank: check.rank, rankLabel: L(D(`Prof.${RANK_KEYS[check.rank]}`)), trained: check.rank > 0 });

/** Skills in two columns, read down the first, then the second, as the sheet lists them. */
function skillRows(actor) {
  const rows = proficiencyChecks(actor).filter(check => check.group === "skill").map(rollRow);
  const half = Math.ceil(rows.length / 2);
  return rows.slice(0, half).flatMap((row, index) => [row, rows[half + index]].filter(Boolean));
}

/** The party whose sheet the Party button opens, and why it can't: there is none, or this player may not see it. */
function partySheet(actor, user = globalThis.game?.user) {
  const party = globalThis.game?.actors?.party ?? partyFor(actor);
  if (!party) return { party: null, tip: L(E("NoParty")) };
  const seen = user?.isGM || party.testUserPermission?.(user, "LIMITED") !== false;
  return { party: seen ? party : null, tip: L(E(seen ? "Party" : "PartyHidden")) };
}

function toolRows(actor) {
  const { party, tip } = partySheet(actor);
  return [
    { action: "exSheet", icon: "fa-file-lines", tip: L(E("Sheet")) },
    { action: "exParty", icon: "fa-users", tip, disabled: !party }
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
  const due = typeof actor.shortRest === "function" && actor.isOwner && hp.max > 0 && hp.value > 0 && hp.value <= hp.max / 2;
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
    activity: { icon: "fa-campground", caption: L(E("Rest")), name: dice ? F(E("HitDice"), dice) : L(E("Rest")), due, open: menu === "rest", initiative: init === null ? "" : signed(init), tip: L(E("RestTip")) },
    checks: menu === "checks" ? checkGroups(actor) : [],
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

  static #onParty() { partySheet(this.actor).party?.sheet?.render?.(true); }

  /** A rest, with dnd5e's own dialog (the Hit Dice to spend). */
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
  const redraw = () => { if (bar.rendered) bar.render({ parts: ["bar"] }); };
  Hooks.on("updateActor", actor => { if (ours(actor) || actor?.type === "group") redraw(); });
  // the Party button and the party's rests follow the groups and which one is primary
  for (const hook of ["createActor", "deleteActor"]) Hooks.on(hook, actor => { if (actor?.type === "group") redraw(); });
  for (const hook of ["createSetting", "updateSetting"]) Hooks.on(hook, entry => { if (entry?.key === "dnd5e.primaryParty") redraw(); });
  for (const hook of ["createItem", "updateItem", "deleteItem", "createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) Hooks.on(hook, item => { if (ours(item?.parent ?? item?.actor)) bar.render({ parts: ["bar"] }); });
  window.addEventListener?.("resize", () => bar?.syncScale());
}
