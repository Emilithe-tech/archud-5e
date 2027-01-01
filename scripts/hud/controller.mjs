/**
 * The Action HUD: the creature on the left, what it can do in the middle, its target on the right, and a rail with the
 * turn (action, bonus action, reaction, movement), the action tabs and shortcuts. Shown during combat for the creature the
 * user is acting as. The rules underneath are dnd5e's.
 */
import { companionsOf } from "./companions.mjs";
import { commandActions, switchTo, tokenOf } from "./companion-hud.mjs";
import { closeTabMenu, fitRailTabs, toggleTabMenu } from "./rail-fit.mjs";
import { clearCompanionMovement, patchMovementHistory } from "./companion-movement.mjs";
import { queuePlayerList, watchCover } from "./player-list.mjs";
import { INTEL_FACT_IDS, LIE_CONDITIONS, LIE_DAMAGE_TYPES, MODULE_ID, SAVE_KEYS, setting, typedNumber } from "./constants.mjs";
import { asHud, hudActing } from "./sheet-sync.mjs";
import { isLeadWindow } from "./windows.mjs";
import { FAVORITE_FILTERS, HUD_TABS, HUD_TIMING_FILTERS, OPEN_SEARCH_TABS } from "./catalog.mjs";
import { CHAT_MIN_HEIGHT, clearChatLog, exportChatLog, getChatLayout, nextChatSnap, openFullCard, setChatLayout, setMessageMode } from "./chat.mjs";
import { livePicks } from "./availability.mjs";
import { buildComposer, conditionText, creatureRowRules, strikeOutcomeCard, useTargets } from "./composers.mjs";
import { textsPending, textsRead } from "./rules-text.mjs";
import { answerQuestion, openQuestions, questionAction, questionDraft, questionOf, questionRow, sendAsk } from "./recall-ask.mjs";
import { clearProfiles, combatantForActor, economyCycleKey, ensureCombatEconomy, getCombatEconomy, resetCombatEconomy } from "./economy.mjs";
import { applyDraft, changeDraft, editDraft, plainReading, resetDraft } from "./custom-actions.mjs";
import { activityAt, executeHudAction, findHudAction, unarmedDC } from "./execution.mjs";
import { DEGREES, areaOf, attackLabel, bestSave, checkResult, damageDetail, damageSummary, placeActivityArea, regionTokens, rerollWithInspiration, rollActivityDamage, rollAnotherAttack, rollDamageAfterStrike, rollStrikeDamage, rollTargetSave, rollsDamage, saveOf, savesFromChat, strikeResult, targetTokens } from "./outcomes.mjs";
import { getTargetIntelPresentation, isAlly } from "./target-intel.mjs";
import { dropHeldAction, fireHeldAction, getHeldActions, holdHudAction } from "./held.mjs";
import { applyRoll, ownsTarget, requestApply } from "./damage-relay.mjs";
import { applyIncoming, dismissIncoming, incomingView, queueEntries } from "./incoming.mjs";
import { dyingState, rollDeathSave } from "./dying.mjs";
import { abilityLabel, activeConditions, concentration, conditionReference, effectItem, legendary, partyMembers } from "./dnd5e.mjs";
import { rulePage, standardAction } from "./standard.mjs";
import { gentleTextWheel } from "./wheel.mjs";
import { HEIGHT_PX, heightCss, heightPx } from "./sizes.mjs";
import { HOTKEYS } from "./keys.mjs";
import { isOn, setOn } from "./power.mjs";
import { bonusFormula, initiativeFormula, rollInitiativeWith } from "./initiative.mjs";
import { HUD_PARTS, hudRefreshPartsForActor, mapHudParts } from "./invalidation.mjs";
import { captureTabs, playTabs, sinkComposer } from "./motion.mjs";
import { getHudPreferences, plannedTokens, prepareHudAction, rememberedSelections, removePreparedHudAction, setHudPreferences, togglePartyPin, togglePinnedAction } from "./preferences.mjs";
import { HOTKEY_CARDS, buildHudContext, cardColumnsFor } from "./projection.mjs";
import { trimPortraits } from "./portraits.mjs";
import { applyCurrentTheme } from "./themes.mjs";
import { afterDice, rollFlyText, showFlyText } from "./fly-text.mjs";
import { createHudRefreshScheduler } from "./refresh-scheduler.mjs";
import { watchSidebar } from "./sidebar.mjs";
import { allCardsContext, allLayout, playerAllContext } from "./all.mjs";
import { creatureContext, isCreature } from "./creature.mjs";
import { concealFacts, creatureKey, factValue, knownLies, partyKey, resetIntel, revealFacts, setFact, toggleFact, toggleIwrEntry } from "./target-intel.mjs";
import { createHistoryMacro, moveStep, saveMacroSteps, stepOf } from "./macro.mjs";
import { getHudUndoHistory, noteTargetStatus, recordHudMovement, undoHudActionsThrough, undoLastHudAction } from "./undo.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
// The All panel's height is dragged in 10px steps, between the composer's minimum and the window's room.
const PANEL_STEP = 10;
const TEMPLATE = part => `modules/${MODULE_ID}/templates/action-hud/${part}.hbs`;
export const PARTIALS = ["gauges", "cost", "card", "composer", "glyphs", "art", "chat", "rail-tab", "intel", "creature", "outcome", "cr-rowtext", "macro-step"].map(name => TEMPLATE(`partials/${name}`));
export const PART_TEMPLATES = ["hero", "main", "target", "rail"].map(TEMPLATE);

let selectedTokenId = "";

function targetKey(token) {
  return String(token?.document?.uuid ?? token?.uuid ?? token?.id ?? "");
}

function localTargetTokens(user, token = null, targeted = null) {
  const targets = [...(user?.targets ?? [])];
  if (!token || typeof targeted !== "boolean") return targets;
  const key = targetKey(token);
  const withoutToken = targets.filter(entry => entry !== token && (!key || targetKey(entry) !== key));
  return targeted ? [...withoutToken, token] : withoutToken;
}

/** The actor the HUD follows: the token last taken control of, else the current one while in combat, else your active combatant. */
export function controlledCombatActor(current = null) {
  const combat = globalThis.game?.combat;
  if (!combat) return null;
  const usable = token => Boolean(token?.actor && ["character", "npc", "vehicle"].includes(token.actor.type) && (game.user.isGM || token.actor.isOwner));
  const controlled = globalThis.canvas?.tokens?.controlled ?? [];
  const chosen = controlled.find(token => token.id === selectedTokenId && usable(token)) ?? [...controlled].reverse().find(usable);
  if (chosen && combatantForActor(chosen.actor, combat)) return chosen.actor;
  if (current && combatantForActor(current, combat)) return current;
  const active = combat.combatant?.actor;
  if (active && (game.user.isGM || active.isOwner)) return active;
  if (game.user.isGM) return active ?? null;
  return Array.from(combat.combatants ?? []).map(entry => entry.actor).find(actor => actor?.isOwner) ?? null;
}

/** Whether a GM's click on this token opens its Intel: a creature that isn't the party's, and not on its own turn. */
function intelOnClick(token) {
  if (!game.user?.isGM || !token?.actor || !setting("gmIntelOnClick", false)) return false;
  if (isAlly(token.actor, game.user)) return false;
  const current = game.combat?.combatant;
  return !(current && (current.tokenId === token.id || current.token?.id === token.id));
}

/** Rolling straight from the HUD: Alt for advantage, Ctrl for disadvantage, Shift to hide the roll from the players. */
const rollKeys = event => ({ config: { ...(event?.altKey ? { advantage: true } : {}), ...(event?.ctrlKey || event?.metaKey ? { disadvantage: true } : {}) }, message: event?.shiftKey ? { rollMode: "blind" } : {} });

/** A master's turn starts: its companions' seats start their turn too. */
async function startCompanionTurns(combatant, combat) {
  for (const actor of companionsOf(combatant?.actor, { combat })) {
    const seat = combatantForActor(actor, combat);
    if (seat?.isSeat) await resetCombatEconomy(seat, combat);
  }
}

const sameActor = (a, b) => Boolean(a && b && (a.uuid ?? a.id) === (b.uuid ?? b.id));

const HUD_BASE_HEIGHT = 1080;
const HUD_MIN_WIDTH = 1560;
function hudScale(rightInset) {
  const chosen = String(setting("actionHudScale", "auto") ?? "auto");
  const fixed = Number(chosen);
  // A chosen size, as far as the window allows: never so big that the HUD is narrower inside than its layout needs.
  if (chosen !== "auto" && Number.isFinite(fixed) && fixed > 0) return Math.round(Math.max(0.5, Math.min(fixed, (window.innerWidth - rightInset) / HUD_MIN_WIDTH)) * 100) / 100;
  const fit = Math.min(window.innerHeight / HUD_BASE_HEIGHT, (window.innerWidth - rightInset) / HUD_MIN_WIDTH);
  // Below 1920×1080 the HUD shrinks to fit rather than running off the screen (a 1366×768 laptop gets ~0.7).
  return Number.isFinite(fit) ? Math.round(Math.max(0.5, Math.min(2, fit)) * 100) / 100 : 1;
}

const usableRightRect = element => {
  const rect = element?.getBoundingClientRect?.();
  return rect && rect.width > 0 && rect.right > 0 && rect.left > window.innerWidth * 0.5 && rect.left < window.innerWidth ? rect : null;
};

/**
 * Where the sidebar's panel visibly starts: the left edge of the first painted element (a background, a border or a
 * background image) within its content, a few levels down. Its content box can start left of the panel it draws (a
 * transparent margin or padding), and its tab strip beside it is transparent below the buttons.
 */
function paintedLeft(root) {
  let level = root ? [root] : [];
  let best = null;
  for (let depth = 0; depth < 4 && level.length; depth++) {
    const next = [];
    for (const element of level) {
      const rect = usableRightRect(element);
      if (!rect) continue;
      const style = window.getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) continue;
      const fill = style.backgroundColor && !/^(transparent|rgba\([^)]*,\s*0\))$/.test(style.backgroundColor.replace(/\s+/g, " "));
      const painted = fill || (style.backgroundImage && style.backgroundImage !== "none") || parseFloat(style.borderLeftWidth) > 0;
      if (painted) best = best === null ? rect.left : Math.min(best, rect.left);
      else next.push(...element.children);
    }
    level = next;
  }
  return best;
}

const blankComposer = () => ({ kind: "", actionId: "", sub: "", selections: {}, view: "quick", holding: false, subject: "", layer: "", memberId: "", macroId: "", historySelection: [] });
const reducedMotion = () => Boolean(globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);

/**
 * Where a condition's hover card goes, in the HUD's own pixels relative to its column: beside the portrait, level with the
 * icon, slid up so its bottom stays 8px inside the screen (and never above the screen's top). Screen values are in screen px.
 */
export function conditionCardPlace({ side = "right", scale = 1, sectionTop = 0, sectionLeft = 0, iconTop = 0, artLeft = 0, artRight = 0, cardWidth = 300, cardHeight = 0, viewHeight = Infinity, margin = 8 }) {
  const ratio = scale || 1;
  let top = (iconTop - sectionTop) / ratio;
  const overflow = sectionTop + (top + cardHeight) * ratio - (viewHeight - margin);
  if (overflow > 0) top -= overflow / ratio;
  top = Math.max(top, (margin - sectionTop) / ratio);
  const left = side === "left" ? (artLeft - sectionLeft) / ratio - cardWidth - 8 : (artRight - sectionLeft) / ratio + 8;
  return { top: Math.round(top), left: Math.round(left) };
}

export class ArcHud extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "archud",
    tag: "section",
    // Styles/action-hud.css scopes each round's rules to its class.
    classes: ["archud", "arc-hud", "arc-dnd5e", "themed", "theme-dark", "px-vh", "px-nt", "px2", "px3", "px4", "px5", "px6", "px7", "px8", "px9", "px10", "px11", "px12"],
    window: { frame: false, positioned: false },
    actions: {
      toggleParty: ArcHud.#onToggleParty,
      openMember: ArcHud.#onOpenMember,
      pinMember: ArcHud.#onPinMember,
      openLayer: ArcHud.#onOpenLayer,
      setTab: ArcHud.#onSetTab,
      openTabMenu: ArcHud.#onOpenTabMenu,
      setTiming: ArcHud.#onSetTiming,
      setFavFilter: ArcHud.#onSetFavFilter,
      setSpellRank: ArcHud.#onSetSpellRank,
      setProfFilter: ArcHud.#onSetProfFilter,
      openSearch: ArcHud.#onOpenSearch,
      closeSearch: ArcHud.#onCloseSearch,
      page: ArcHud.#onPage,
      useCard: ArcHud.#onUseCard,
      cxEdit: ArcHud.#onCxEdit,
      cxStep: ArcHud.#onCxStep,
      cxAdd: ArcHud.#onCxAdd,
      cxRemove: ArcHud.#onCxRemove,
      cxSave: ArcHud.#onCxSave,
      cxCancel: ArcHud.#onCxCancel,
      cxReset: ArcHud.#onCxReset,
      switchCreature: ArcHud.#onSwitchCreature,
      commandCompanion: ArcHud.#onCommandCompanion,
      applyDamage: ArcHud.#onApplyDamage,
      openIncoming: ArcHud.#onOpenIncoming,
      closeIncoming: ArcHud.#onCloseIncoming,
      applyIncoming: ArcHud.#onApplyIncoming,
      applyQueued: ArcHud.#onApplyQueued,
      dismissQueued: ArcHud.#onDismissQueued,
      back: ArcHud.#onBack,
      setView: ArcHud.#onSetView,
      toggleRules: ArcHud.#onToggleRules,
      heroReroll: ArcHud.#onHeroReroll,
      toggleChip: ArcHud.#onToggleChip,
      pickGlyph: ArcHud.#onPickGlyph,
      stepGlyph: ArcHud.#onStepGlyph,
      setLevel: ArcHud.#onSetLevel,
      setAmount: ArcHud.#onSetAmount,
      useComposer: ArcHud.#onUseComposer,
      openItem: ArcHud.#onOpenItem,
      sendToChat: ArcHud.#onSendToChat,
      stepBonus: ArcHud.#onStepBonus,
      addToPlan: ArcHud.#onAddToPlan,
      hold: ArcHud.#onHold,
      cancelHold: ArcHud.#onCancelHold,
      confirmHold: ArcHud.#onConfirmHold,
      fireHeld: ArcHud.#onFireHeld,
      dropHeld: ArcHud.#onDropHeld,
      openList: ArcHud.#onOpenList,
      openConditions: ArcHud.#onOpenConditions,
      condStep: ArcHud.#onCondStep,
      condRemove: ArcHud.#onCondRemove,
      condAdd: ArcHud.#onCondAdd,
      condChat: ArcHud.#onCondChat,
      selectHistory: ArcHud.#onSelectHistory,
      undoTo: ArcHud.#onUndoTo,
      undoLast: ArcHud.#onUndoLast,
      saveMacro: ArcHud.#onSaveMacro,
      macroEdit: ArcHud.#onMacroEdit,
      macroCancel: ArcHud.#onMacroCancel,
      macroSave: ArcHud.#onMacroSave,
      macroPick: ArcHud.#onMacroPick,
      macroRemove: ArcHud.#onMacroRemove,
      macroNew: ArcHud.#onMacroNew,
      macroKind: ArcHud.#onMacroKind,
      macroAdd: ArcHud.#onMacroAdd,
      macroMove: ArcHud.#onMacroMove,
      runMacro: ArcHud.#onRunMacro,
      editMacro: ArcHud.#onEditMacro,
      saveSequence: ArcHud.#onSaveMacro,
      removePlanned: ArcHud.#onRemovePlanned,
      clearPlan: ArcHud.#onClearPlan,
      runPlan: ArcHud.#onRunPlan,
      endTurn: ArcHud.#onEndTurn,
      undoEndTurn: ArcHud.#onUndoEndTurn,
      openTarget: ArcHud.#onOpenTarget,
      setRtab: ArcHud.#onSetRtab,
      toggleChatCard: ArcHud.#onToggleChatCard,
      chatFullCard: ArcHud.#onChatFullCard,
      sendChat: ArcHud.#onSendChat,
      setMessageMode: ArcHud.#onSetMessageMode,
      exportChat: ArcHud.#onExportChat,
      clearChat: ArcHud.#onClearChat,
      recall: ArcHud.#onRecall,
      scan: ArcHud.#onScan,
      resetIntel: ArcHud.#onResetIntel,
      askPick: ArcHud.#onAskPick,
      askSend: ArcHud.#onAskSend,
      answerQuestion: ArcHud.#onAnswerQuestion,
      qStep: ArcHud.#onQuestionStep,
      qSend: ArcHud.#onQuestionSend,
      qNone: ArcHud.#onQuestionNone,
      intelLie: ArcHud.#onIntelLie,
      intelLieStep: ArcHud.#onIntelLieStep,
      intelLieAdd: ArcHud.#onIntelLieAdd,
      intelLieRemove: ArcHud.#onIntelLieRemove,
      intelLieReveal: ArcHud.#onIntelLieReveal,
      intelLieTrue: ArcHud.#onIntelLieTrue,
      intelLieForget: ArcHud.#onIntelLieForget,
      targetMember: ArcHud.#onTargetMember,
      openSheet: ArcHud.#onOpenSheet,
      rollSave: ArcHud.#onRollSave,
      toggleMinimized: ArcHud.#onToggleMinimized,
      rollInitiative: ArcHud.#onRollInitiative,
      rollNpcInitiative: ArcHud.#onRollNpcInitiative,
      initiativeKinds: ArcHud.#onInitiativeKinds,
      pickInitiativeKind: ArcHud.#onPickInitiativeKind,
      rollDamage: ArcHud.#onRollDamage,
      placeArea: ArcHud.#onPlaceArea,
      removeArea: ArcHud.#onRemoveArea,
      rollSpellDamage: ArcHud.#onRollSpellDamage,
      saveCycle: ArcHud.#onSaveCycle,
      focusTarget: ArcHud.#onFocusTarget,
      unfocusTarget: ArcHud.#onUnfocusTarget,
      clearTargets: ArcHud.#onClearTargets,
      rollRecovery: ArcHud.#onRollDeathSave,
      toggleInspiration: ArcHud.#onToggleInspiration,
      legendaryResistance: ArcHud.#onLegendaryResistance,
      nextAttack: ArcHud.#onNextAttack,
      applyStatus: ArcHud.#onApplyStatus,
      crCat: ArcHud.#onCrCat,
      crPick: ArcHud.#onCrPick,
      crGo: ArcHud.#onCrGo,
      crMenu: ArcHud.#onCrMenu,
      endMenu: ArcHud.#onEndMenu,
      crMenuPick: ArcHud.#onCrMenuPick,
      crFact: ArcHud.#onCrFact,
      crFactsAll: ArcHud.#onCrFactsAll,
      crFactsGroup: ArcHud.#onCrFactsGroup,
      crSheet: ArcHud.#onCrSheet,
      crItem: ArcHud.#onCrItem,
      openParty: ArcHud.#onOpenParty
    }
  };

  static PARTS = {
    hero: { template: TEMPLATE("hero"), templates: PARTIALS },
    // A long macro or list of targets keeps its place across re-renders.
    main: { template: TEMPLATE("main"), templates: PARTIALS, scrollable: ['[data-mc-scroll="view"]', '[data-mc-scroll="table"]', '[data-mc-scroll="list"]', '[data-mc-scroll="pick"]', '[data-out-scroll="side"]', '[data-out-scroll="wide"]'] },
    target: { template: TEMPLATE("target"), templates: PARTIALS },
    rail: { template: TEMPLATE("rail"), templates: PARTIALS }
  };

  actor = null;

  state = { mid: "cards", tab: "favorites", timing: "all", searchOpen: false, query: "", page: 0, partyOpen: false, chip: "", composer: blankComposer(), targetTokens: null, focusTokenId: null, requestedSave: null,
    rtab: "target", unread: 0, chatOpenId: "", chatDraft: "", scale: 1, initiativeKind: "", initiativeBonus: "", initiativeKindsOpen: false, spellRank: "all",
    cat: "all", pick: "", menuOpen: false, crQuery: "", lastStrike: null, crOut: null, incomingOpen: false, incomingId: "" };

  #rollPrompted = "";
  #recovering = false;
  #dieRolling = false;
  #revealFor = "";
  #context = null;
  #motion = new Set();
  #applying = new Set(); // token ids whose damage is being applied (a player's waits for the GM)
  #incomingHidden = new Set(); // hits applied from this window whose entry hasn't cleared yet
  #incomingShown = ""; // the hit whose flag is on screen, so a new one slides out and a redraw doesn't
  #queueHidden = new Set(); // hits applied or dismissed from the GM's damage queue whose entry hasn't cleared yet

  #play(...kinds) {
    for (const kind of kinds) this.#motion.add(kind);
  }

  async #leave(selector, duration = 120) {
    const element = this.element?.querySelector(selector);
    if (!element || reducedMotion()) return;
    element.classList.add("leaving");
    await new Promise(resolve => window.setTimeout(resolve, duration));
  }

  /** The last context, for code (and tests) that needs what the player is looking at. */
  get context() {
    return this.#context;
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    if (!this.actor) return context;
    const view = this.#focusedState();
    let hud = buildHudContext(this.actor, view);
    const due = hud.initiative?.needsRoll ? `${game.combat?.id}:${hud.initiative.combatantId}` : "";
    if (due && this.state.rtab === "chat" && this.#rollPrompted !== due) {
      this.state.rtab = "target";
      hud = buildHudContext(this.actor, { ...view, rtab: "target" });
    }
    if (due) this.#rollPrompted = due;
    if (this.#revealFor && hud.initiative?.rolled && hud.initiative.combatantId === this.#revealFor) {
      hud.initiative.reveal = true;
      this.#revealFor = "";
    }
    const queue = this.#damageQueue();
    if (queue) Object.assign(hud, { damageQueue: queue, queueButton: true, counts: { ...hud.counts, damage: queue.length } });
    const questions = this.#questions();
    if (questions) Object.assign(hud, { questionRows: questions, questionButton: questions.length > 0 || this.state.composer?.kind === "questions", counts: { ...hud.counts, questions: questions.length } });
    const askPresentation = this.state.mid === "composer" && this.state.composer.kind === "ask" ? this.#askPresentation() : null;
    let composer = null;
    if (this.state.mid === "composer") {
      const action = hud.actions.find(entry => entry.id === this.state.composer.actionId) ?? null;
      const owner = action?.ownerActor ?? this.actor;
      const area = this.state.composer.area ?? {};
      const areaTokens = area.regions?.length ? regionTokens(area.regions) : hud.tokens;
      const areaSaves = area.cast ? savesFromChat(area.usageId ?? "", areaTokens, { dc: area.dc ?? 0, since: area.since ?? 0, abilities: area.abilities ?? null }) : {};
      composer = buildComposer(this.actor, this.state, { ...hud, targetRows: hud.targetView.rows, ownerEconomy: getCombatEconomy(owner), areaSaves, focusTokenId: this.state.focusTokenId, targetOrder: this.#targets().map(token => token.id), askPresentation });
      if (!composer) this.state.mid = "cards";
    }
    if (this.state.mid === "cards" && !hud.cards) {
      hud = buildHudContext(this.actor, view);
      if (queue) Object.assign(hud, { damageQueue: queue, queueButton: true, counts: { ...hud.counts, damage: queue.length } });
      if (questions) Object.assign(hud, { questionRows: questions, questionButton: questions.length > 0, counts: { ...hud.counts, questions: questions.length } });
    }
    // The GM's creature panel: a creature's All tab, instead of the card grid.
    const onAll = !composer && this.state.mid === "cards" && this.state.tab === "all";
    let creature = onAll && isCreature(this.actor) ? creatureContext(this.actor, { ...this.state, query: this.state.crQuery }, hud) : null;
    // A character's All tab: the same panel for a character, in the layout this player picked; the cards layout keeps
    // the card grid instead.
    let allCards = null;
    if (onAll && !isCreature(this.actor)) {
      const layout = allLayout();
      if (layout === "cards") allCards = allCardsContext(this.actor, { ...this.state, query: this.state.crQuery }, hud);
      else creature = playerAllContext(this.actor, { ...this.state, query: this.state.crQuery }, hud, { layout });
    }
    if (creature && this.state.pick && !creature.rowsById[this.state.pick]) this.state.pick = "";
    // …whose pick opens on what it does and, after it is used, on the result (an attack's hit and damage, a check's result)
    for (const view of creature?.decorate ?? []) {
      const row = creature.rowsById[this.state.pick];
      if (!row) break;
      view.rules = creatureRowRules(this.actor, row);
      view.noRules = !view.rules.length;
      if (this.state.crOut?.rowId === row.id) view.out = strikeOutcomeCard(this.actor, this.state.crOut);
    }
    // The picked row opens on what it does, to read before it is used.
    for (const row of creature?.sections?.flatMap(section => section.rows) ?? []) {
      if (!row.on) continue;
      row.rules = creatureRowRules(this.actor, row);
      row.noRules = !row.rules.length;
      // …and, after its attack, on the result: the hit and the damage it rolled, with the GM's apply buttons
      if (this.state.crOut?.rowId === row.id) row.out = strikeOutcomeCard(this.actor, this.state.crOut);
    }
    hud.targetList = this.#targetList(hud, composer);
    // The target column shows one creature of several (picked, or the first card): no "+N targets" note under it.
    if (this.state.focusTokenId || composer?.out?.cards?.length) hud.targetView = { ...hud.targetView, multiple: false };
    hud.targetBack = !hud.targetList && this.state.focusTokenId && (hud.tokens?.length ?? 0) > 1 && !composer?.out?.cards?.length && this.state.rtab !== "chat"
      ? game.i18n.format("ARCHUD.ActionHud.DnD.TargetsCount", { count: hud.tokens.length }) : "";
    const incoming = this.#incomingContext(options);
    this.#context = { ...hud, composer, creature, allCards, incoming };
    return {
      ...context, ...hud, composer, creature, allCards, incoming, state: this.state, chip: this.state.chip,
      cardsView: !composer && !creature, panelGrip: Boolean(creature || allCards), searchOpen: this.state.searchOpen || OPEN_SEARCH_TABS.includes(this.state.tab), searchFixed: OPEN_SEARCH_TABS.includes(this.state.tab), query: this.state.query,
      requestedSave: this.state.requestedSave,
      motion: Object.fromEntries([...this.#motion].map(kind => [kind, true])),
      isGM: Boolean(game.user?.isGM),
      minimized: this.collapsed
    };
  }

  /**
   * Whether the player shrank the HUD to its one-line bar. Not `minimized`: that is ApplicationV2's own window state,
   * and a forced render that sees it true "restores" the app (taking the HUD's class off and leaving it full size).
   */
  get collapsed() {
    return Boolean(setting("actionHudMinimized", false));
  }

  /* ---------- initiative ---------- */

  /** @this {ArcHud} */
  static async #onRollInitiative() {
    const combat = game.combat;
    const combatant = combatantForActor(this.actor, combat);
    if (!combat || !combatant || Number.isFinite(combatant.initiative) || this.#dieRolling) return;
    const kind = this.state.initiativeKind || this.#context?.initiative?.rollKind?.id || "";
    const bonus = bonusFormula(this.state.initiativeBonus);
    if (bonus === null) {
      ui.notifications.warn(game.i18n.format("ARCHUD.ActionHud.Initiative.BonusBad", { text: this.state.initiativeBonus }));
      this.element?.querySelector("[data-init-bonus]")?.focus();
      return;
    }
    this.state.initiativeKindsOpen = false;
    this.#dieRolling = true;
    try {
      this.#playDiceSound();
      await this.#tumbleDie();
      this.#revealFor = combatant.id;
      await rollInitiativeWith(this.actor, kind, { bonus, combat });
      this.state.initiativeBonus = "";
    } finally {
      this.#dieRolling = false;
    }
  }

  #playDiceSound() {
    const src = CONFIG.sounds?.dice;
    if (!src) return;
    let mode = "public";
    try { mode = game.settings.get("core", "messageMode") ?? "public"; } catch { mode = "public"; }
    const played = foundry.audio?.AudioHelper?.play?.({ src, volume: 0.8, autoplay: true, loop: false }, mode === "public");
    played?.catch?.(() => {});
  }

  async #tumbleDie() {
    const card = this.element?.querySelector(".ah-init-art");
    const die = card?.querySelector(".ah-init-die i");
    if (!card || !die || reducedMotion()) return;
    card.classList.add("rolling");
    const shadow = card.querySelector(".ah-init-shadow");
    const fall = "cubic-bezier(0.5, 0, 0.9, 0.5)";
    const rise = "cubic-bezier(0.1, 0.5, 0.5, 1)";
    const tumble = die.animate([
      { transform: "translate(0, 0) rotate(0deg) scale(1)", easing: rise },
      { transform: "translate(-30px, -64px) rotate(-160deg) scale(1.06)", offset: 0.15, easing: fall },
      { transform: "translate(-14px, 70px) rotate(-340deg) scale(1.14, 0.82)", offset: 0.34, easing: rise },
      { transform: "translate(14px, 6px) rotate(-470deg) scale(1)", offset: 0.47, easing: fall },
      { transform: "translate(28px, 70px) rotate(-590deg) scale(1.1, 0.88)", offset: 0.6, easing: rise },
      { transform: "translate(18px, 46px) rotate(-650deg) scale(1)", offset: 0.69, easing: fall },
      { transform: "translate(6px, 70px) rotate(-700deg) scale(1.05, 0.95)", offset: 0.78, easing: "ease-out" },
      { transform: "translate(0, 70px) rotate(-720deg) scale(1)", opacity: 1, offset: 0.88, easing: "ease-in" },
      { transform: "translate(0, 70px) rotate(-720deg) scale(0.2)", opacity: 0 }
    ], { duration: 1150, fill: "forwards" });
    shadow?.animate([
      { transform: "translateX(0) scale(0.55)", opacity: 0.35 },
      { transform: "translateX(-30px) scale(0.3)", opacity: 0.15, offset: 0.15 },
      { transform: "translateX(-14px) scale(1.1)", opacity: 0.8, offset: 0.34 },
      { transform: "translateX(14px) scale(0.55)", opacity: 0.35, offset: 0.47 },
      { transform: "translateX(28px) scale(1.05)", opacity: 0.75, offset: 0.6 },
      { transform: "translateX(18px) scale(0.85)", opacity: 0.55, offset: 0.69 },
      { transform: "translateX(6px) scale(1)", opacity: 0.75, offset: 0.78 },
      { transform: "translateX(0) scale(1)", opacity: 0.7, offset: 0.88 },
      { transform: "translateX(0) scale(0.2)", opacity: 0 }
    ], { duration: 1150, fill: "forwards" });
    await tumble.finished.catch(() => {});
  }

  /** @this {ArcHud} */
  static #onInitiativeKinds() {
    this.state.initiativeKindsOpen = !this.state.initiativeKindsOpen;
    this.render({ parts: ["target"] });
  }

  /** @this {ArcHud} */
  static #onPickInitiativeKind(_event, target) {
    this.state.initiativeKind = String(target.dataset.kind ?? "");
    this.state.initiativeKindsOpen = false;
    this.render({ parts: ["target"] });
  }

  /** @this {ArcHud} */
  static async #onRollNpcInitiative() {
    if (!game.user.isGM) return;
    await game.combat?.rollNPC({ skipDialog: true });
  }

  /** @this {ArcHud} */
  static async #onToggleMinimized() {
    const collapsing = !this.collapsed;
    const still = reducedMotion();
    if (collapsing && !still && this.element) {
      this.element.classList.add("ah-sinking");
      await new Promise(resolve => window.setTimeout(resolve, 150));
    }
    await game.settings.set(MODULE_ID, "actionHudMinimized", collapsing);
    this.element?.classList.toggle("ah-collapsed", collapsing);
    await this.render({ force: true });
    this.element?.classList.remove("ah-sinking");
    if (!collapsing && !still && this.element) {
      this.element.classList.add("ah-rising");
      window.setTimeout(() => this.element?.classList.remove("ah-rising"), 240);
    }
  }

  /* ---------- rendering ---------- */

  #chatFocus = null;
  #chatScroll = null;
  #chatToBottom = true;
  #railBefore = null;
  #card = null;
  #cardTimer = null;
  #cardKeep = null;

  async _preRender(context, options) {
    await super._preRender(context, options);
    const input = this.element?.querySelector("[data-hud-chat]");
    this.#chatFocus = input && document.activeElement === input ? { start: input.selectionStart, end: input.selectionEnd } : null;
    const log = this.element?.querySelector("[data-hud-chat-log]");
    this.#chatScroll = log ? { top: log.scrollTop, atBottom: log.scrollHeight - log.scrollTop - log.clientHeight < 12 } : null;
    this.#railBefore = this.element ? captureTabs(this.element, this.state.scale || 1) : null;
  }

  _onRender(context, options) {
    super._onRender(context, options);
    document.body?.classList.add("arc-hud-active");
    watchCover(this.element);
    queuePlayerList();
    this.#motion.clear();
    this.#restoreChat();
    const before = this.#railBefore;
    this.#railBefore = null;
    fitRailTabs(this.element);
    if (before && this.element) playTabs(this.element, before, this.state.scale || 1);
    const tooltip = game.tooltip;
    if (tooltip?.element && !tooltip.element.isConnected) tooltip.deactivate?.();
    this.syncBounds();
    applyCurrentTheme(this.element, this.actor);
    trimPortraits(this.element);
    this.element.classList.toggle("composer-open", Boolean(context.composer));
    this.element.classList.toggle("ah-collapsed", Boolean(context.minimized));
  }

  #restoreChat() {
    const log = this.element?.querySelector("[data-hud-chat-log]");
    if (log) {
      const keep = this.#chatScroll && !this.#chatScroll.atBottom && !this.#chatToBottom;
      log.scrollTop = keep ? this.#chatScroll.top : log.scrollHeight;
      this.#chatToBottom = false;
    }
    const input = this.element?.querySelector("[data-hud-chat]");
    if (input && this.#chatFocus && document.activeElement !== input) {
      input.focus({ preventScroll: true });
      input.setSelectionRange(this.#chatFocus.start ?? input.value.length, this.#chatFocus.end ?? input.value.length);
    }
  }

  /** The composer's minimum height in the HUD's pixels (Display page: px or % of the window). */
  #panelLow() {
    return heightPx(setting("panelMin", "326"), { windowHeight: window.innerHeight, scale: this.state.scale || 1 });
  }

  /** How tall the All panel may get right now: the window's room above the bar, never under the composer's minimum. */
  #panelRoom() {
    const scale = this.state.scale || 1;
    return Math.max(this.#panelLow(), Math.min(HEIGHT_PX.max, Math.floor(window.innerHeight / scale - 150)));
  }

  /** Keep the All panel's height (Composer maximum height, in px, on steps of 10); the stylesheet follows --ah-panel-h. */
  async #setPanelHeight(height) {
    const low = this.#panelLow();
    const stepped = low + Math.round((Math.max(low, Math.min(HEIGHT_PX.max, height)) - low) / PANEL_STEP) * PANEL_STEP;
    this.element?.style.setProperty("--ah-panel-h", `${stepped}px`);
    if (String(stepped) !== String(setting("panelHeight", "326"))) await game.settings.set(MODULE_ID, "panelHeight", String(stepped));
  }

  /** Drag the grip on the All panel's top edge: up makes it taller, down shorter; it stays where it is let go. */
  #dragPanel(event, grip) {
    if (event.button !== 0) return;
    event.preventDefault();
    grip.setPointerCapture?.(event.pointerId);
    const scale = this.state.scale || 1;
    const room = this.#panelRoom();
    const low = this.#panelLow();
    const start = Math.min(room, Math.max(low, heightPx(setting("panelHeight", "326"), { windowHeight: window.innerHeight, scale })));
    const startY = event.clientY;
    let height = start, moved = false;
    grip.classList.add("hot");
    const move = moveEvent => {
      const delta = (startY - moveEvent.clientY) / scale;
      if (!moved && Math.abs(delta) <= 3) return;
      moved = true;
      height = Math.round(Math.min(room, Math.max(low, start + delta)));
      this.element?.style.setProperty("--ah-panel-h", `${height}px`);
    };
    const up = () => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      grip.removeEventListener("pointercancel", up);
      grip.classList.remove("hot");
      if (moved) void this.#setPanelHeight(height);
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
    grip.addEventListener("pointercancel", up);
  }

  #dragChat(event, grip, column) {
    if (event.button !== 0) return;
    event.preventDefault();
    grip.setPointerCapture?.(event.pointerId);
    const scale = this.state.scale || 1;
    const layout = getChatLayout(scale);
    const startY = event.clientY;
    let height = layout.height, moved = false;
    const move = moveEvent => {
      const delta = (startY - moveEvent.clientY) / scale;
      if (!moved && Math.abs(delta) <= 3) return;
      moved = true;
      height = Math.round(Math.min(layout.max, Math.max(CHAT_MIN_HEIGHT, layout.height + delta)));
      column.style.height = `${height}px`;
      column.classList.toggle("up", height > CHAT_MIN_HEIGHT);
    };
    const up = async () => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      grip.removeEventListener("pointercancel", up);
      const remembered = height > CHAT_MIN_HEIGHT + 8 && height < layout.max - 8 ? { set: height } : {};
      await setChatLayout(moved ? { height, ...remembered } : { height: nextChatSnap(layout) }, scale);
      this.#chatToBottom = true;
      this.render({ parts: ["target"] });
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
    grip.addEventListener("pointercancel", up);
  }

  async #sendChat() {
    const input = this.element?.querySelector("[data-hud-chat]");
    const text = String(input?.value ?? this.state.chatDraft ?? "").trim();
    if (!text) return;
    this.state.chatDraft = "";
    if (input) input.value = "";
    this.#chatToBottom = true;
    try {
      await ui.chat.processMessage(text);
    } catch (error) {
      this.state.chatDraft = text;
      if (input) input.value = text;
      ui.notifications.error(error?.message || String(error));
    }
  }

  _attachPartListeners(partId, element, options) {
    super._attachPartListeners(partId, element, options);
    // The wheel over rules text moves two lines a notch.
    element.addEventListener("wheel", event => gentleTextWheel(event, element), { passive: false });
    if (partId === "hero") {
      // Right-click on the incoming flag takes the hit off without applying it.
      element.addEventListener("contextmenu", event => {
        const flag = event.target.closest?.(".ah-inc-flag[data-id]");
        if (!flag) return;
        event.preventDefault();
        void this.#tuckIncoming(".ah-inc-flag").then(() => dismissIncoming(this.actor, flag.dataset.id));
      });
    }
    if (partId === "hero" || partId === "target") {
      // Condition icons: hovering one shows its card, which stays while the pointer is on it.
      element.addEventListener("pointerover", event => {
        if (event.target.closest?.(".pt-ccard")) return clearTimeout(this.#cardTimer);
        const icon = event.target.closest?.(".ah-ci[data-condition-id]");
        if (icon) this.#showConditionCard(icon, element);
      });
      element.addEventListener("pointerout", event => {
        const from = event.target.closest?.(".ah-ci, .pt-ccard");
        if (!from) return;
        const to = event.relatedTarget;
        if (to?.closest?.(".pt-ccard") || (to && to.closest?.(".ah-ci") === from)) return;
        this.#scheduleHideCard();
      });
      const keep = this.#cardKeep;
      if (keep && keep.part === partId) {
        const icon = element.querySelector(`.ah-ci[data-condition-id="${keep.id}"]`);
        if (icon) this.#showConditionCard(icon, element);
      }
    }
    if (partId === "target") {
      const input = element.querySelector("[data-hud-chat]");
      input?.addEventListener("input", event => { this.state.chatDraft = event.currentTarget.value; });
      input?.addEventListener("keydown", event => {
        if (event.key !== "Escape") event.stopPropagation();
        if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); void this.#sendChat(); }
        else if (event.key === "Escape") { event.stopPropagation(); event.currentTarget.blur(); }
      });
      // Initiative's bonus or penalty: the formula beside the title follows while it's typed, and Enter rolls.
      const bonus = element.querySelector("[data-init-bonus]");
      bonus?.addEventListener("input", event => {
        this.state.initiativeBonus = event.currentTarget.value;
        const formula = initiativeFormula(this.actor, this.state);
        if (formula) element.querySelector(".ah-init-formula")?.replaceChildren(formula);
      });
      bonus?.addEventListener("keydown", event => {
        event.stopPropagation();
        if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); void ArcHud.#onRollInitiative.call(this); }
        else if (event.key === "Escape") event.currentTarget.blur();
      });
      const grip = element.querySelector("[data-hud-grip]");
      grip?.addEventListener("pointerdown", event => this.#dragChat(event, grip, element));
    }
    if (partId === "main") {
      // An opened fact editor scrolls into view inside the composer.
      element.querySelector(".pt-iled")?.scrollIntoView?.({ block: "nearest" });
      for (const select of element.querySelectorAll("[data-q-type]")) {
        select.addEventListener("change", event => {
          const id = event.currentTarget.dataset.qType;
          const type = event.currentTarget.value;
          this.#qdrafts.set(id, type ? [{ type, value: null }] : []);
          this.render({ parts: ["main"] });
        });
      }
      for (const select of element.querySelectorAll("[data-lie-type]")) {
        select.addEventListener("change", event => {
          const entry = this.state.composer?.lie?.draft?.[Number(event.currentTarget.dataset.lieType)];
          if (entry) entry.type = event.currentTarget.value;
        });
      }
      // A false value typed in: kept as it's typed (Send reads it), redrawn on Enter.
      for (const input of element.querySelectorAll("[data-q-value], [data-lie-value]")) {
        // A click selects the whole number, so typing replaces it.
        input.addEventListener("focus", event => { event.currentTarget.select(); event.currentTarget.dataset.fresh = "1"; });
        input.addEventListener("mouseup", event => {
          if (!event.currentTarget.dataset.fresh) return;
          event.preventDefault();
          delete event.currentTarget.dataset.fresh;
        });
        input.addEventListener("input", event => {
          const box = event.currentTarget;
          const value = typedNumber(box.value);
          if (value === null) return;
          if (box.dataset.qValue !== undefined) this.#setQuestionValue(box.dataset.qValue, value);
          else this.#setLieValue(box.dataset.lieValue, value);
        });
        input.addEventListener("keydown", event => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          event.currentTarget.blur();
          this.render({ parts: ["main"] });
        });
      }
      // The GM's change to an action: its selects, and numbers typed in (kept as typed, redrawn on Enter).
      for (const select of element.querySelectorAll("[data-cx], [data-cx-kind]")) {
        select.addEventListener("change", event => {
          const box = event.currentTarget;
          const [field, index] = box.dataset.cx ? [box.dataset.cx, -1] : ["kind", box.dataset.cxKind];
          this.#editChange({ field, index: Number(index), value: box.value });
        });
      }
      for (const input of element.querySelectorAll("[data-cx-num]")) {
        input.addEventListener("focus", event => { event.currentTarget.select(); event.currentTarget.dataset.fresh = "1"; });
        input.addEventListener("mouseup", event => {
          if (!event.currentTarget.dataset.fresh) return;
          event.preventDefault();
          delete event.currentTarget.dataset.fresh;
        });
        input.addEventListener("input", event => {
          const box = event.currentTarget;
          const value = typedNumber(box.value);
          if (value !== null) this.#editChange({ field: box.dataset.cxNum, index: Number(box.dataset.index ?? -1), value }, false);
        });
        input.addEventListener("keydown", event => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          event.currentTarget.blur();
          this.render({ parts: ["main"] });
        });
      }
      const amount = element.querySelector("[data-amount-box]");
      amount?.addEventListener("focus", event => event.currentTarget.select());
      amount?.addEventListener("input", event => {
        const value = typedNumber(event.currentTarget.value);
        if (value !== null) this.#pickAmount(value, false);
      });
      amount?.addEventListener("change", () => this.render({ parts: ["main"] }));
      amount?.addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } });
      // The All panel's top edge has a grip.
      const panelGrip = element.querySelector("[data-panel-grip]");
      panelGrip?.addEventListener("pointerdown", event => this.#dragPanel(event, panelGrip));
      panelGrip?.addEventListener("dblclick", () => this.#setPanelHeight(this.#panelLow()));
      const search = element.querySelector("[data-hud-search]");
      if (search) {
        search.addEventListener("input", event => {
          this.state.query = event.currentTarget.value;
          this.state.page = 0;
          this.#renderCardsOnly();
        });
        search.addEventListener("keydown", event => {
          event.stopPropagation();
          if (event.key === "Escape") ArcHud.#onCloseSearch.call(this);
        });
      }
      for (const list of element.querySelectorAll("[data-mc-list]")) list.addEventListener("pointerdown", event => this.#dragStep(event, list));
      const mcSearch = element.querySelector("[data-mc-search]");
      if (mcSearch) {
        mcSearch.addEventListener("input", event => {
          const query = event.currentTarget.value.trim().toLowerCase();
          const edit = this.#macroEditState();
          if (edit) edit.query = event.currentTarget.value;
          for (const item of element.querySelectorAll(".pt-mli[data-search]")) item.hidden = Boolean(query) && !item.dataset.search.includes(query);
        });
        mcSearch.addEventListener("keydown", event => {
          event.stopPropagation();
          if (event.key === "Enter") { event.preventDefault(); element.querySelector(".pt-mli:not([hidden])")?.click(); }
          else if (event.key === "Escape") {  // closes New's list, keeps the edit
            event.preventDefault();
            const edit = this.#macroEditState();
            if (edit) { Object.assign(edit, { adding: false, query: "" }); this.render({ parts: ["main"] }); }
          }
        });
        if (!this.#mcSearchFocused) { this.#mcSearchFocused = true; requestAnimationFrame(() => mcSearch.focus({ preventScroll: true })); }
      } else this.#mcSearchFocused = false;
      // A step opened from the table, or just added, is scrolled into view in the list.
      if (this.#mcReveal) {
        this.#mcReveal = false;
        const on = element.querySelector(".pt-msteps .pt-mst.on");
        const list = on?.closest("[data-mc-scroll]");
        const reveal = () => {
          if (!on?.isConnected || !list) return;
          if (on.offsetTop < list.scrollTop) list.scrollTop = on.offsetTop;
          else if (on.offsetTop + on.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = on.offsetTop + on.offsetHeight - list.clientHeight;
        };
        reveal();
        setTimeout(reveal, 0);  // after Foundry puts back the list's old scroll position
      }
      // New's dashed step shows the action under the pointer
      const hi = element.querySelector("[data-mc-hi]");
      if (hi) for (const item of element.querySelectorAll(".pt-mli")) item.addEventListener("pointerenter", () => { hi.textContent = item.querySelector("span")?.textContent ?? ""; });
      const crSearch = element.querySelector("[data-cr-search]");
      if (crSearch) {
        const filter = () => {
          const query = crSearch.value.trim().toLowerCase();
          this.state.crQuery = crSearch.value;
          for (const row of element.querySelectorAll("[data-creature-panel] [data-search]")) {
            row.hidden = Boolean(query) && !row.dataset.search.includes(query) && !row.textContent.toLowerCase().includes(query);
            if (!row.matches(".cr-row")) continue;
            for (let next = row.nextElementSibling; next?.matches?.(".cr-rules, .cr-out"); next = next.nextElementSibling) next.hidden = row.hidden;
          }
          // a line of chips goes when none of its chips is left, with the text it had open
          for (const line of element.querySelectorAll("[data-creature-panel] .al-line")) {
            line.hidden = ![...line.querySelectorAll("[data-search]")].some(chip => !chip.hidden);
            for (let next = line.nextElementSibling; next?.matches?.(".cr-rules, .cr-out"); next = next.nextElementSibling) next.hidden = line.hidden;
          }
          for (const sub of element.querySelectorAll("[data-cr-sub]")) {
            let next = sub.nextElementSibling, any = false;
            while (next && !next.matches("[data-cr-sub]")) { if (next.matches(".cr-row, .al-line, .al-li") && !next.hidden) any = true; next = next.nextElementSibling; }
            sub.hidden = !any;
          }
        };
        crSearch.addEventListener("input", filter);
        crSearch.addEventListener("keydown", event => {
          event.stopPropagation();
          if (event.key === "Escape") { crSearch.value = ""; filter(); crSearch.blur(); }
        });
        if (crSearch.value) filter();
        // a search that hides the suggested row lets go of it, so the row is there to land on
        const landing = this.#crLanding && element.querySelector(`[data-creature-panel] .cr-row[data-row-id="${String(this.#crLanding).replace(/["\\]/g, "\\$&")}"]`);
        if (landing?.hidden) { crSearch.value = ""; filter(); }
      }
      element.querySelector("[data-creature-panel]")?.addEventListener("keydown", event => {
        const row = event.target.closest?.("[data-action='crPick'][data-row-id]");
        if (!row) return;
        if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); if (this.state.pick === row.dataset.rowId) ArcHud.#onCrGo.call(this); else ArcHud.#onCrPick.call(this, event, row); }
        else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault(); event.stopPropagation();
          const rows = [...element.querySelectorAll("[data-creature-panel] [data-action='crPick'][data-row-id]:not([hidden])")];
          rows[rows.indexOf(row) + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
        }
      });
      const scroller = element.querySelector("[data-cr-scroll]");
      if (scroller && this.#crScroll) { scroller.scrollTop = this.#crScroll; }
      if (scroller && this.#crPicked) {
        // the row just picked, with its text, in view
        this.#crPicked = false;
        const row = scroller.querySelector(".cr-row.on, .al-li.on, .al-line.on");
        let text = null;
        for (let next = row?.nextElementSibling; next?.matches?.(".cr-rules, .cr-out"); next = next.nextElementSibling) text = next;
        text?.scrollIntoView?.({ block: "nearest" });
        row?.scrollIntoView?.({ block: "nearest" });
        this.#crScroll = scroller.scrollTop;
        // after the suggestion, the row it brought you to has the focus: Enter uses it, the arrows move on
        if (this.#crLanding && row?.dataset?.rowId === this.#crLanding) row.focus?.({ preventScroll: true });
      }
      this.#crLanding = "";
      scroller?.addEventListener("scroll", () => { this.#crScroll = scroller.scrollTop; }, { passive: true });
      // A character's All tab as cards: the search hides what doesn't match (a kind with nothing left goes too), and the
      // buttons beside it jump to a kind.
      const alSearch = element.querySelector("[data-al-search]");
      if (alSearch) {
        const filter = () => {
          const query = alSearch.value.trim().toLowerCase();
          this.state.crQuery = alSearch.value;
          for (const head of element.querySelectorAll("[data-al-sec]")) {
            const grid = head.nextElementSibling;
            let any = false;
            for (const card of grid?.querySelectorAll?.(".ah-card") ?? []) {
              card.hidden = Boolean(query) && !card.textContent.toLowerCase().includes(query);
              any ||= !card.hidden;
            }
            head.hidden = !any;
            if (grid) grid.hidden = !any;
            const jump = element.querySelector(`[data-al-jump="${head.dataset.alSec}"]`);
            if (jump) jump.disabled = !any;
          }
        };
        alSearch.addEventListener("input", filter);
        alSearch.addEventListener("keydown", event => {
          event.stopPropagation();
          if (event.key === "Escape") { alSearch.value = ""; filter(); alSearch.blur(); }
        });
        if (alSearch.value) filter();
        for (const jump of element.querySelectorAll("[data-al-jump]")) {
          jump.addEventListener("click", () => {
            const head = element.querySelector(`[data-al-sec="${jump.dataset.alJump}"]`);
            if (head && scroller) scroller.scrollTop = head.offsetTop - scroller.offsetTop;
          });
        }
      }
      element.querySelector("[data-hud-cards]")?.addEventListener("wheel", event => {
        const pages = Number(event.currentTarget.dataset.pages) || 1;
        if (pages < 2) return;
        event.preventDefault();
        const page = Math.max(0, Math.min(pages - 1, this.state.page + (event.deltaY > 0 ? 1 : -1)));
        if (page === this.state.page) return;
        this.state.page = page;
        this.#play("cards");
        this.render({ parts: ["main"] });
      }, { passive: false });
      // Right-click steps an option back down, and pins or unpins a card in Favorites.
      element.addEventListener("contextmenu", event => {
        const glyph = event.target.closest("[data-action='stepGlyph']");
        const card = event.target.closest("[data-action='useCard']");
        if (glyph) {
          event.preventDefault();
          this.#step(glyph.dataset.key, -1, Number(glyph.dataset.max) || 1);
        } else if (card && !card.dataset.saved) {
          event.preventDefault();
          togglePinnedAction(this.actor, card.dataset.cardId).then(() => this.render({ parts: ["main", "rail"] }));
        }
      });
    }
  }

  async #renderCardsOnly() {
    const field = this.element?.querySelector("[data-hud-search]");
    const caret = field?.selectionStart ?? null;
    await this.render({ parts: ["main"] });
    const next = this.element?.querySelector("[data-hud-search]");
    if (next) { next.focus(); if (caret !== null) next.setSelectionRange(caret, caret); }
  }

  syncBounds() {
    if (!this.element) return;
    // Edge to edge: the HUD runs right up to the sidebar's panel, or to the screen's edge when it's collapsed. The
    // sidebar's tab strip (v13+) is a transparent column beside the panel with its buttons at the top, so it doesn't
    // count: measuring the whole #sidebar left a strip of map between the HUD and the panel.
    const content = document.querySelector("#sidebar-content") ?? document.querySelector("#sidebar");
    const painted = paintedLeft(content);
    const box = usableRightRect(content);
    const boundary = painted ?? box?.left ?? window.innerWidth;
    const inset = Math.max(0, Math.ceil(window.innerWidth - boundary));
    const scale = hudScale(inset);
    this.element.style.setProperty("--ah-right-inset", `${inset}px`);
    this.element.style.setProperty("--ah-scale", String(scale));
    fitRailTabs(this.element);
    // the composer's minimum and maximum height (Display page: px, or % of the window that follows it; the stylesheet keeps
    // the maximum inside the window and never under the minimum)
    this.element.style.setProperty("--ah-panel-lo", heightCss(setting("panelMin", "326")));
    this.element.style.setProperty("--ah-panel-h", heightCss(setting("panelHeight", "326")));
    const rescaled = scale !== this.state.scale;
    this.state.scale = scale;
    const middle = this.element.querySelector(".ah-mid");
    // A page holds as many cards as the grid really shows across, so count its columns rather than estimating them.
    const grid = middle?.querySelector("[data-hud-cards]");
    const tracks = grid ? getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length : 0;
    const columns = tracks > 1 ? tracks : middle?.offsetWidth ? cardColumnsFor(middle.offsetWidth) : this.state.columns;
    const parts = [];
    if (columns && columns !== this.state.columns) {
      this.state.columns = columns;
      if (this.state.mid === "cards") parts.push("main");
    }
    if (rescaled && this.state.rtab === "chat") parts.push("target");
    if (parts.length) this.render({ parts });
  }

  async showForCombat({ force = false } = {}) {
    // ArcHUD turned off by this player: nothing shows until the button turns it back on.
    if (!isOn()) return this.rendered ? this.close() : null;
    if (!force && !setting("autoShow", true) && !this.rendered) return null;
    const actor = controlledCombatActor(this.actor);
    if (!actor) return this.close();
    if (!sameActor(actor, this.actor)) {
      const { filters, pins, recent } = getHudPreferences(actor);
      // A creature opens on All; a character on Favorites, or on its attacks while it has nothing there yet.
      const first = isCreature(actor) ? "all" : pins.length || recent.length ? "favorites" : "strikes";
      const tab = !filters.tab || filters.tab === "favorites" ? first : filters.tab;
      const favFilter = FAVORITE_FILTERS.includes(filters.favorites) ? filters.favorites : recent.length && !pins.length ? "recent" : "favorited";
      // the GM's damage queue isn't about one creature, so it stays open
      const queue = this.state.mid === "composer" && this.state.composer?.kind === "damage" ? this.state.composer : null;
      this.#leaveComposer();
      this.state = { ...this.state, mid: "cards", tab, timing: HUD_TIMING_FILTERS.includes(filters.timing) ? filters.timing : "all", favFilter, searchOpen: false, query: "", page: 0, chip: "", composer: blankComposer(), initiativeKind: "", initiativeBonus: "",
        cat: "all", pick: "", menuOpen: false, crQuery: "", lastStrike: null, crOut: null, incomingOpen: false, incomingId: "" };
      if (queue) Object.assign(this.state, { mid: "composer", composer: queue });
    }
    this.actor = actor;
    this.state.targetTokens = localTargetTokens(game.user);
    this.#takePendingIntel();
    await ensureCombatEconomy(actor);
    return this.render({ force: true });
  }

  /** A creature the GM just clicked: open its Intel. */
  pendingIntel = "";
  #takePendingIntel() {
    const tokenId = this.pendingIntel;
    if (!tokenId) return false;
    this.pendingIntel = "";
    if (!canvas?.tokens?.get?.(tokenId)?.actor) return false;
    this.#leaveComposer();
    this.state.mid = "composer";
    this.state.chip = "";
    this.state.composer = { ...blankComposer(), kind: "defenses", subject: "target", tokenId };
    return true;
  }

  refresh(parts = null) {
    if (!game.combat || !isOn()) return this.rendered ? this.close() : null;
    const actor = controlledCombatActor(this.actor);
    // Closed while the creature wasn't in the encounter yet (it rolled initiative to join): it shows now.
    if (!actor || !sameActor(actor, this.actor) || !this.rendered) return this.showForCombat();
    if (this.#takePendingIntel()) return this.render({ parts: ["main", "target", "rail"] });
    const mapped = mapHudParts(parts);
    return this.render(mapped?.length ? { parts: mapped } : { force: true });
  }

  async close(options = {}) {
    if (this.rendered && this.element && !reducedMotion()) {
      this.element.classList.add("leaving");
      await new Promise(resolve => window.setTimeout(resolve, 180));
    }
    closeTabMenu();
    const result = await super.close({ animate: false, ...options });
    document.body?.classList.remove("arc-hud-active");
    queuePlayerList();
    return result;
  }

  toggleVisibility() {
    return this.rendered ? this.close() : this.showForCombat({ force: true });
  }

  /* ---------- state helpers ---------- */

  closeComposer() {
    return this.#closeComposer();
  }

  /**
   * What the open composer leaves behind when something takes its place: Ask about closed without a pick reveals in the
   * GM's order, and an area placed for something that was never used comes off the scene.
   */
  #leaveComposer() {
    const composer = this.state.composer;
    if (!composer || composer.left) return;
    composer.left = true;
    if (composer.kind === "ask") sendAsk(composer.messageId, null);
    if (composer.used || composer.area?.cast) return;
    for (const id of composer.area?.regions ?? []) canvas?.scene?.regions?.get?.(id)?.delete?.().catch(error => console.warn(`${MODULE_ID} | Couldn't remove the unused area`, error));
  }

  #openComposer(changes) {
    this.#leaveComposer();
    const remembered = changes.actionId ? livePicks(this.#action(changes.actionId), rememberedSelections(getHudPreferences(this.actor).remembered?.[changes.actionId], changes.actionId)) : {};
    this.#play(this.state.mid === "composer" ? "swap" : "open");
    this.state.mid = "composer";
    this.state.chip = "";
    this.state.composer = { ...blankComposer(), selections: { ...remembered }, ...changes };
    return this.render({ parts: ["main"] });
  }

  async #closeComposer() {
    if (this.state.mid !== "composer") return this.render({ parts: ["main"] });
    this.#leaveComposer();
    const closing = this.state.composer;
    await sinkComposer(this.element);
    // Something else opened while it sank (a card clicked mid-close): that one stays open.
    if (this.state.composer !== closing) return this.render({ parts: ["main"] });
    this.#play("close");
    this.state.mid = "cards";
    this.state.chip = "";
    this.state.composer = blankComposer();
    this.state.focusTokenId = null;
    return this.render({ parts: ["main", "target"] });
  }

  #action(id) {
    return this.#context?.actions?.find(action => action.id === id) ?? null;
  }

  /* Results, area spells, several targets ---------- */

  /** The targets, in the order they were targeted. */
  #targets() {
    return (this.state.targetTokens ?? [...(game.user?.targets ?? [])]).filter(Boolean);
  }

  /** The state the panels read, with the creature picked from several targets first (the target column shows it). */
  #focusedState() {
    // A creature the GM clicked: Intel and the target column are both about it.
    const intelToken = this.#intelToken();
    if (intelToken) return { ...this.state, targetTokens: [intelToken] };
    const tokens = this.#targets();
    const focus = this.state.focusTokenId;
    if (!focus || !tokens.some(token => token.id === focus)) {
      if (focus && !tokens.some(token => token.id === focus)) this.state.focusTokenId = null;
      return this.state;
    }
    return { ...this.state, targetTokens: [tokens.find(token => token.id === focus), ...tokens.filter(token => token.id !== focus)] };
  }

  /** Several targets: the target column lists them, with what the last attack did to each. */
  #targetList(hud, composer) {
    const tokens = hud.tokens ?? [];
    if (this.state.rtab === "chat" || tokens.length < 2 || this.state.focusTokenId || composer?.out?.cards?.length || hud.initiative) return null;
    const results = this.state.composer?.results ?? {};
    const aim = this.state.composer?.result?.tokenId ?? null;
    const rows = tokens.map(token => {
      const presentation = getTargetIntelPresentation(token, { viewerActor: this.actor, user: game.user });
      const result = results[token.id] ?? null;
      return {
        id: token.id, name: presentation.name ?? token.name, img: presentation.img || token.document?.texture?.src || token.actor?.img || "",
        band: presentation.health?.visible ? game.i18n.localize(presentation.health.state ?? "") : "",
        aim: token.id === aim, hasDeg: Boolean(result?.degree), degCls: `pt-deg ${result?.degree ?? "none"}`, degLabel: result ? attackLabel(result.degree) : "",
        amount: result?.damage ? String(result.damage.total) : ""
      };
    });
    return { count: tokens.length, rows };
  }

  /** Run an action as its owner (a companion's own actions run as the companion). */
  async #execute(action, options = {}) {
    if (!action) return { success: false };
    const owner = action.ownerActor ?? this.actor;
    const result = await executeHudAction(owner, action.baseId ?? action.id, { targetToken: this.#targetToken(), ...options });
    return result;
  }

  /** The creature the GM clicked, while its Intel is open. */
  #intelToken() {
    const tokenId = this.state.mid === "composer" && this.state.composer.kind === "defenses" ? this.state.composer.tokenId : "";
    const token = tokenId ? canvas?.tokens?.get?.(tokenId) : null;
    return token?.actor ? token : null;
  }

  /** The creature Intel is about: the one the GM clicked, else the target. */
  #intelActor() {
    return this.#intelToken()?.actor ?? this.#targetToken()?.actor ?? null;
  }

  async #toggleFact(key) {
    const actor = this.#intelActor();
    if (!actor || !game.user.isGM) return;
    const fact = key.slice(5);
    await (fact.includes(":") ? toggleIwrEntry(actor, fact) : toggleFact(actor, fact));
    return this.render({ parts: ["main", "target"] });
  }

  #step(key, delta, max) {
    if (String(key).startsWith("fact:")) return this.#toggleFact(key);
    const selections = this.state.composer.selections;
    selections[key] = Math.max(0, Math.min(max, (Number(selections[key]) || 0) + delta));
    return this.render({ parts: ["main"] });
  }

  #afterUse(result, { keepComposer = false } = {}) {
    if (result?.success && !keepComposer) this.#closeComposer();
    else this.render({ parts: ["main"] });
  }

  #targetToken() {
    return (this.state.targetTokens ?? [...(game.user?.targets ?? [])])[0] ?? null;
  }

  /* ---------- left: hero and party ---------- */

  /** @this {ArcHud} */
  static async #onToggleParty() {
    if (this.state.partyOpen) await this.#leave(".ah-plist", 120);
    else this.#play("roster");
    this.state.partyOpen = !this.state.partyOpen;
    this.render({ parts: ["hero", "main"] });
  }

  /** @this {ArcHud} */
  static #onOpenMember(event, target) {
    const memberId = target.dataset.memberId;
    if (this.state.mid === "composer" && this.state.composer.kind === "member" && this.state.composer.memberId === memberId) {
      this.#closeComposer();
      return this.render({ parts: ["hero"] });
    }
    this.#openComposer({ kind: "member", memberId });
    this.render({ parts: ["hero"] });
  }

  /**
   * The party in the middle; the button again closes it.
   * @this {ArcHud}
   */
  static #onOpenParty() {
    if (this.state.mid === "composer" && this.state.composer.kind === "party") return this.#closeComposer();
    this.state.partyOpen = false;
    return this.#openComposer({ kind: "party" });
  }

  /** @this {ArcHud} */
  static async #onPinMember(event, target) {
    event?.stopPropagation?.();
    await togglePartyPin(this.actor, target.dataset.memberId);
    this.render({ parts: ["hero", "main"] });
  }

  /** @this {ArcHud} */
  static #onOpenLayer(event, target) {
    this.#openComposer({ kind: "defenses", subject: target.dataset.subject || "self", layer: target.dataset.layer || "" });
  }

  /* ---------- middle: tabs, cards, search ---------- */

  /**
   * The More button at the end of the tabs: the tabs that don't fit in the rail.
   * @this {ArcHud}
   */
  static #onOpenTabMenu(event, target) {
    toggleTabMenu(this.element, target);
  }

  /** @this {ArcHud} */
  static async #onSetTab(event, target) {
    const tab = target.dataset.tab;
    if (!HUD_TABS.some(entry => entry.id === tab) && tab !== "all") return;
    const closing = this.state.mid === "composer" ? this.state.composer : null;
    if (closing) {
      this.#leaveComposer();
      await sinkComposer(this.element);
      // Something else opened while it sank: that one stays open, over the new tab.
      if (this.state.composer !== closing) {
        Object.assign(this.state, { tab, page: 0 });
        return this.render({ parts: ["main", "rail"] });
      }
    }
    this.#play(closing ? "close" : "cards");
    this.state = { ...this.state, tab, page: 0, mid: "cards", composer: blankComposer(), searchOpen: false, query: "" };
    await this.render({ parts: ["main", "rail"] });
    this.#saveFilters({ tab });
  }

  #pendingFilters = {};
  #saveFiltersTimer = null;
  #saveFilters(filters) {
    Object.assign(this.#pendingFilters, filters);
    const actor = this.actor;
    clearTimeout(this.#saveFiltersTimer);
    this.#saveFiltersTimer = setTimeout(() => {
      const pending = this.#pendingFilters;
      this.#pendingFilters = {};
      if (actor) void setHudPreferences(actor, { filters: pending });
    }, 1500);
  }

  /** @this {ArcHud} */
  static async #onSetProfFilter(event, target) {
    this.#play("cards");
    this.state.profFilter = String(target.dataset.timing ?? "all");
    this.state.page = 0;
    await this.render({ parts: ["main"] });
  }

  /** @this {ArcHud} */
  static async #onSetTiming(event, target) {
    const timing = target.dataset.timing;
    if (!HUD_TIMING_FILTERS.includes(timing)) return;
    this.#play("cards");
    this.state.timing = timing;
    this.state.page = 0;
    await this.render({ parts: ["main"] });
    this.#saveFilters({ timing });
  }

  /**
   * Favorites: Favorited (pinned) or Recent (what was used last). Kept per character like the other filters.
   * @this {ArcHud}
   */
  static async #onSetFavFilter(event, target) {
    const favorites = target.dataset.timing;
    if (!FAVORITE_FILTERS.includes(favorites)) return;
    this.#play("cards");
    this.state.favFilter = favorites;
    this.state.page = 0;
    await this.render({ parts: ["main"] });
    this.#saveFilters({ favorites });
  }

  /** @this {ArcHud} */
  static async #onSetSpellRank(event, target) {
    this.#play("cards");
    this.state.spellRank = String(target.dataset.timing ?? "all");
    this.state.page = 0;
    await this.render({ parts: ["main"] });
  }

  /** @this {ArcHud} */
  static async #onOpenSearch() {
    this.#play("search");
    this.state.searchOpen = true;
    this.state.query = "";
    await this.render({ parts: ["main"] });
    this.element?.querySelector("[data-hud-search]")?.focus();
  }

  /** @this {ArcHud} */
  static #onCloseSearch() {
    this.state.searchOpen = false;
    this.state.query = "";
    this.state.page = 0;
    this.render({ parts: ["main"] });
  }

  /** @this {ArcHud} */
  static #onPage(event, target) {
    this.#play("cards");
    const absolute = target.dataset.page !== undefined ? Number(target.dataset.page) : NaN;
    this.state.page = Math.max(0, Number.isFinite(absolute) ? absolute : this.state.page + (Number(target.dataset.delta) || 0));
    this.render({ parts: ["main"] });
  }

  /** @this {ArcHud} */
  static async #onUseCard(event, target) {
    const id = target.dataset.cardId;
    if (target.dataset.saved) return this.#loadSequence(id);
    // The Proficiencies tab rolls the check straight away.
    if (target.dataset.check) return this.#rollProficiency(target.dataset.check, event);
    const action = this.#action(id);
    if (!action) return;
    // Command a companion: given at once, then its HUD.
    if (action.kind === "command") return this.#command(this.actor, action);
    // A macro opens on what it does; Run plays it.
    if (action.kind === "macro") return this.#openComposer({ kind: "macro", macroId: action.macroId, actionId: "" });
    this.#openComposer({ kind: "action", actionId: action.id });
  }

  /** A skill, ability check, saving throw or tool from the Proficiencies tab. */
  async #rollProficiency(slug, event) {
    const [group, key] = String(slug).split(":");
    const { config, message } = rollKeys(event);
    const roll = {
      skill: () => this.actor.rollSkill?.({ skill: key, ...config }, { configure: false }, message),
      tool: () => this.actor.rollToolCheck?.({ tool: key, ...config }, { configure: false }, message),
      ability: () => this.actor.rollAbilityCheck?.({ ability: key, ...config }, { configure: false }, message),
      save: () => this.actor.rollSavingThrow?.({ ability: key, ...config }, { configure: false }, message)
    }[group];
    await roll?.();
  }

  /* The GM's change to an action ---------- */

  /** The action the open composer is about, and what its text says it costs and does. */
  #changeSubject() {
    if (this.state.mid !== "composer" || this.state.composer.kind !== "action") return null;
    const action = this.#action(this.state.composer.actionId);
    if (!action || !["item-action", "system-action"].includes(action.kind)) return null;
    return { owner: action.ownerActor ?? this.actor, subject: action, read: plainReading(action.baseCost ?? action.cost, action.baseEffects ?? {}) };
  }

  /** The pen: opens the editor on the change already made, else on what the text says; again, closes it. @this {ArcHud} */
  static #onCxEdit() {
    const composer = this.state.composer;
    if (composer.cx) return ArcHud.#onCxCancel.call(this);
    const found = game.user?.isGM ? this.#changeSubject() : null;
    if (!found) return undefined;
    composer.cx = changeDraft(found.owner, found.subject, found.read);
    composer.cxRead = found.read;
    return this.render({ parts: ["main"] });
  }

  #editChange(edit, redraw = true) {
    const composer = this.state.composer;
    if (!composer.cx) return undefined;
    composer.cx = editDraft(composer.cx, edit);
    return redraw ? this.render({ parts: ["main"] }) : undefined;
  }

  /** @this {ArcHud} */
  static #onCxStep(event, target) {
    const draft = this.state.composer.cx;
    if (!draft) return undefined;
    const index = Number(target.dataset.index ?? -1);
    const field = target.dataset.field;
    const current = field === "attacks" ? draft.attacks : draft.includes?.[index]?.count;
    return this.#editChange({ field, index, value: (Number(current) || 0) + (Number(target.dataset.step) || 0) });
  }

  /** @this {ArcHud} */
  static #onCxAdd() { return this.#editChange({ field: "add" }); }

  /** @this {ArcHud} */
  static #onCxRemove(event, target) { return this.#editChange({ field: "remove", index: Number(target.dataset.index) }); }

  /** Reset: the editor goes back to what the action's text says; Save keeps it. @this {ArcHud} */
  static #onCxReset() {
    const composer = this.state.composer;
    if (!composer.cx) return undefined;
    composer.cx = resetDraft(composer.cx, composer.cxRead);
    return this.render({ parts: ["main"] });
  }

  /** @this {ArcHud} */
  static #onCxCancel() {
    Object.assign(this.state.composer, { cx: null, cxRead: null });
    return this.render({ parts: ["main"] });
  }

  /** Save: the change is kept for the world, and every HUD reads it again. @this {ArcHud} */
  static async #onCxSave() {
    const composer = this.state.composer;
    if (!composer.cx || !game.user?.isGM) return undefined;
    const { cx, cxRead } = composer;
    Object.assign(composer, { cx: null, cxRead: null });
    await applyDraft(cx, cxRead);
    return this.render({ parts: ["main", "hero"] });
  }

  /**
   * The rail's faces: the HUD follows the creature whose token is controlled, so this takes control of it.
   * @this {ArcHud}
   */
  static #onSwitchCreature(event, target) {
    switchTo(target.dataset.tokenId);
  }

  /**
   * Command on a companion's HUD: its master's bonus action (or action).
   * @this {ArcHud}
   */
  static async #onCommandCompanion() {
    const seat = combatantForActor(this.actor);
    const master = seat?.isSeat ? seat.master?.actor : null;
    const action = commandActions(master).find(entry => entry.companionUuid === this.actor?.uuid);
    if (master && action) await this.#command(master, action, { open: false });
  }

  async #command(master, action, { open = true } = {}) {
    const result = await executeHudAction(master, action, { targetToken: null });
    if (!result?.success) return;
    const token = tokenOf(action.companion);
    if (open && token) switchTo(token.id);
    else this.render({ parts: ["hero", "main", "rail"] });
  }

  async #loadSequence(savedId) {
    const entry = getHudPreferences(this.actor).saved.find(saved => saved.id === savedId);
    if (!entry) return;
    for (const step of entry.steps) await prepareHudAction(this.actor, step.actionId, step.selections, this.state.targetTokens ?? []);
    this.#openComposer({ kind: "plan" });
  }

  /* ---------- composers ---------- */

  /** @this {ArcHud} */
  static #onBack() {
    this.#closeComposer();
  }

  /** @this {ArcHud} */
  static #onSetView(event, target) {
    this.state.composer.view = target.dataset.view || "quick";
    this.render({ parts: ["main"] });
  }

  /**
   * The footer's Rules button: the action's whole text in place of the rows, and back.
   * @this {ArcHud}
   */
  static #onToggleRules() {
    this.state.composer.rulesOpen = !(this.#context?.composer?.rulesOpen ?? this.state.composer.rulesOpen);
    this.render({ parts: ["main"] });
  }

  /** @this {ArcHud} */
  static #onToggleChip(event, target) {
    const chip = target.dataset.chip;
    this.state.chip = this.state.chip === chip ? "" : chip;
    this.render({ parts: ["main"] });
  }

  /** @this {ArcHud} */
  static #onPickGlyph(event, target) {
    const { key, value } = target.dataset;
    if (target.dataset.locked) return;
    const step = this.#editingStep();
    const selections = step ? (step.selections ??= {}) : this.state.composer.selections;
    // Toggles (advantage, disadvantage, hidden) switch off when picked again.
    if (target.dataset.toggle && String(selections[key] ?? "") === String(value)) delete selections[key];
    else selections[key] = value;
    this.render({ parts: ["main"] });
  }

  /**
   * Post the action's description card to chat without using it: dnd5e's own card for the item, or a link to the rules.
   * @this {ArcHud}
   */
  static async #onSendToChat() {
    const action = this.#action(this.#context?.composer?.actionId ?? this.state.composer.actionId);
    if (!action) return;
    const owner = action.ownerActor ?? this.actor;
    try {
      if (action.kind === "system-action") {
        const page = rulePage(standardAction(action.actionSlug)?.ruleKey);
        const name = foundry.utils.escapeHTML?.(action.name) ?? action.name;
        const Message = globalThis.ChatMessage?.implementation ?? ChatMessage;
        await Message.create({ speaker: Message.getSpeaker({ actor: owner }), content: page ? `<p><strong>@UUID[${page}]{${name}}</strong></p>` : `<p><strong>${name}</strong></p>` });
        return;
      }
      await owner?.items?.get?.(action.itemId ?? action.spellId)?.displayCard?.();
    } catch (error) {
      console.error(`${MODULE_ID} | Couldn't post ${action.name} to chat`, error);
      ui.notifications.error(game.i18n.format("ARCHUD.ActionHud.DnD.ToChatFailed", { name: action.name }));
    }
  }

  /**
   * A situational bonus or penalty for this roll, −10 to +10.
   * @this {ArcHud}
   */
  static #onStepBonus(event, target) {
    const step = this.#editingStep();
    const selections = step ? (step.selections ??= {}) : this.state.composer.selections;
    const next = Math.max(-10, Math.min(10, Math.trunc(Number(selections.bonus) || 0) + (Number(target.dataset.delta) || 0)));
    if (next) selections.bonus = String(next); else delete selections.bonus;
    this.render({ parts: ["main"] });
  }

  /** The composer's picks, with what it chose by default (the best skill, the lowest slot) filled in. */
  #picks() {
    return { ...(this.#context?.composer?.defaults ?? {}), ...this.state.composer.selections };
  }

  /**
   * Open the sheet of the item behind the composer.
   * @this {ArcHud}
   */
  static #onOpenItem() {
    const action = this.#action(this.#context?.composer?.actionId ?? this.state.composer.actionId);
    const owner = action?.ownerActor ?? this.actor;
    owner?.items?.get?.(action?.itemId ?? action?.spellId)?.sheet?.render(true);
  }

  /** @this {ArcHud} */
  static #onStepGlyph(event, target) {
    if (target.dataset.locked) return;
    this.#step(target.dataset.key, 1, Number(target.dataset.max) || 1);
  }

  /**
   * The slot a spell is cast with.
   * @this {ArcHud}
   */
  static #onSetLevel(event, target) {
    if (target.dataset.disabled) return;
    const index = Number(target.dataset.level);
    const step = this.#editingStep();
    const action = this.#action(step ? this.#context?.composer?.macroEdit?.step?.actionId : this.state.composer.actionId);
    const option = action?.castOptions?.[index];
    if (option && step) {
      (step.selections ??= {}).castOption = String(index);
      step.cast = { level: option.level, key: option.key };
    } else if (option) this.state.composer.selections.castOption = String(index);
    this.render({ parts: ["main"] });
  }

  /**
   * How much goes into one use: a button's own amount, or one more or less of what is shown.
   * @this {ArcHud}
   */
  static #onSetAmount(event, target) {
    if (target.dataset.disabled) return;
    const { amount, step } = target.dataset;
    this.#pickAmount(amount ?? Number(this.#picks().amount ?? 1) + Number(step));
  }

  #pickAmount(value, draw = true) {
    const step = this.#editingStep();
    const most = this.#context?.composer?.levelRow?.number?.max ?? Infinity;
    const picked = String(Math.min(most, Math.max(1, Math.trunc(Number(value)) || 1)));
    if (step) (step.selections ??= {}).amount = picked; else this.state.composer.selections.amount = picked;
    if (draw) this.render({ parts: ["main"] });
  }

  /** @this {ArcHud} */
  static async #onUseComposer(event) {
    const composer = this.state.composer;
    composer.rulesOpen = false;
    const action = this.#action(this.#context?.composer?.actionId ?? composer.actionId);
    if (!action) return;
    const regions = composer.area?.regions ?? [];
    await this.#useInComposer(action, this.#picks(), options => this.#execute(action, options), { event, placed: regions.length ? regions : true });
  }

  /** Use the action open in the composer: `run` does it, and what came of it (the attack, the check, the saves) shows on the right. */
  async #useInComposer(action, picks, run, options) {
    const composer = this.state.composer;
    const token = this.#targetToken();
    const owner = action.ownerActor ?? this.actor;
    const result = await run({ selections: picks, targetToken: token, ...options });
    if (result?.success) {
      composer.used = true;
      // what it was cast at stays picked: with its last slot gone, the next level up would stand in for it
      if (picks.castOption !== undefined) composer.selections.castOption = String(picks.castOption);
    }
    if (result?.success && result.action?.kind === "command") {
      await this.#closeComposer();
      const companion = tokenOf(result.action.companion);
      if (companion) switchTo(companion.id);
      return result;
    }
    const outcome = result?.outcome ?? {};
    const regions = Array.isArray(options.placed) ? options.placed : outcome.regions ?? [];
    const usageId = result?.usage?.message?.id ?? outcome.usageId ?? "";
    const roll = action.kind === "strike" ? result?.output : outcome.attackRoll;
    let keep = false;
    // After an attack, its result shows on the right and the main button becomes the damage it calls for.
    if (result?.success && roll) {
      composer.result = strikeResult(roll, action.kind === "strike" ? result.message : outcome.attackMessage, { token, mode: outcome.mode ?? null, offhand: Boolean(outcome.offhand), usageId, activityId: outcome.activity?.id ?? "" });
      composer.applied = {};
      // A hit rolls its damage, a critical hit its critical damage, and the card shows it.
      await this.#damageOnHit(composer, action, picks);
      if (composer.result?.tokenId) composer.results = { ...(composer.results ?? {}), [composer.result.tokenId]: composer.result };
      // the next attack is worked out from the turn again: part of the same action, or another way
      delete composer.selections.as;
      keep = true;
    }
    // A check (Hide, Study) shows its result on the right too; a player's hidden roll doesn't.
    const check = result?.success && outcome.check ? checkResult(result.output, result.message, { dc: outcome.check.dc, secret: Boolean(picks.secret) }) : null;
    if (check) { composer.check = check; keep = true; }
    if (result?.success && !roll && !check) {
      const entry = action.kind === "system-action" ? standardAction(action.actionSlug) : null;
      const activity = entry ? null : activityAt(owner, action, picks);
      const save = saveOf(activity);
      if (entry?.save || save || rollsDamage(activity) || (regions.length && areaOf(activity))) {
        composer.area = { ...(composer.area ?? {}), regions, cast: true, usageId, since: Date.now() - 1000, dc: entry?.save ? unarmedDC(owner) : save?.dc ?? 0, abilities: entry?.save?.abilities ?? save?.abilities ?? null, picks };
        keep = Boolean(entry?.save || save || rollsDamage(activity));
        if (rollsDamage(activity) && setting("autoRollAbilityDamage", false)) await ArcHud.#onRollSpellDamage.call(this);
      }
    }
    this.#afterUse(result, { keepComposer: keep });
    this.render({ parts: ["hero", "rail"] });
    return result;
  }

  /**
   * A spell's next attack (the second ray, another beam): part of the same casting, so it takes nothing more.
   * @this {ArcHud}
   */
  static async #onNextAttack() {
    const composer = this.state.composer;
    const action = this.#action(composer.actionId);
    if (!action) return;
    const picks = this.#picks();
    const token = this.#targetToken();
    const usageId = composer.result?.usageId ?? "";
    const rolled = await asHud(() => rollAnotherAttack(action.ownerActor ?? this.actor, action, picks, token, usageId));
    if (!rolled) return;
    composer.result = strikeResult(rolled.output, rolled.message, { token, usageId, activityId: composer.result?.activityId ?? "" });
    composer.applied = {};
    await this.#damageOnHit(composer, action, picks);
    if (composer.result?.tokenId) composer.results = { ...(composer.results ?? {}), [composer.result.tokenId]: composer.result };
    this.render({ parts: ["main", "target"] });
  }

  /**
   * A failed save against a grapple or a shove: the creature is grappled, or falls prone.
   * @this {ArcHud}
   */
  static async #onApplyStatus(event, target) {
    const token = this.#targetToken();
    const actor = token?.actor;
    const status = target.dataset.kind;
    if (!actor?.isOwner || !status) return;
    await actor.toggleStatusEffect?.(status, { active: true });
    const action = this.#action(this.state.composer.actionId);
    await noteTargetStatus(action?.ownerActor ?? this.actor, String(action?.baseId ?? action?.id ?? ""), { status, token: token.document?.uuid ?? "" });
    this.render({ parts: ["main", "target"] });
  }

  /** Where the result on show is kept: the composer, or the creature panel's last attack. */
  #outcomeState() {
    return this.state.mid === "composer" ? this.state.composer : (this.state.crOut ??= {});
  }

  /** Roll an attack's damage with the attack's own mode, ability and ammunition, and put it on the result. */
  async #rollDamageInto(holder, action, picks, kind) {
    const owner = action?.ownerActor ?? this.actor;
    if (!action || !holder?.result) return false;
    const token = holder.result.tokenId ? canvas?.tokens?.get?.(holder.result.tokenId) ?? null : this.#targetToken();
    const rolled = await asHud(() => rollStrikeDamage(owner, action, kind, holder.result, picks ?? {}, token));
    if (!rolled?.roll) return false;
    holder.result = { ...holder.result, rolled: kind, damage: { ...damageSummary(rolled.roll), detail: await damageDetail(rolled.roll) }, roll: rolled.roll, damageMessageId: rolled.message?.id ?? null };
    return true;
  }

  /** A hit rolls its damage and a critical hit its critical damage, without another click. */
  async #damageOnHit(holder, action, picks) {
    const degree = holder?.result?.degree;
    if (!setting("autoRollStrikeDamage", true) || holder?.result?.rolled || (degree !== "s" && degree !== "cs")) return false;
    return this.#rollDamageInto(holder, action, picks, degree === "cs" ? "critical" : "damage");
  }

  /**
   * Damage (or Critical) by hand: after a miss the GM overrules, an attack with no target, or the other roll.
   * @this {ArcHud}
   */
  static async #onRollDamage(event, target) {
    const composer = this.state.composer;
    const action = this.#action(composer.actionId);
    if (!await this.#rollDamageInto(composer, action, this.#picks(), target.dataset.kind === "critical" ? "critical" : "damage")) return;
    if (composer.result.tokenId) composer.results = { ...(composer.results ?? {}), [composer.result.tokenId]: composer.result };
    this.render({ parts: ["main", "target"] });
  }

  /**
   * Apply the rolled damage to one creature: the whole roll, half of it, double, or healing. dnd5e takes off its
   * resistances and immunities. The GM, or a player on their own creature, applies it here; for any other creature a
   * player's click asks the GM's window to apply the damage message.
   * @this {ArcHud}
   */
  static async #onApplyDamage(event, target) {
    event?.stopPropagation?.();
    const composer = this.#outcomeState();
    const id = target.dataset.tokenId;
    const token = canvas?.tokens?.get?.(id);
    const roll = composer.result?.roll ?? composer.area?.damage?.roll ?? null;
    if (!token?.actor || !roll || this.#applying.has(id)) return;
    const multiplier = Number(target.dataset.multiplier ?? 1);
    const kind = target.dataset.kind || "full";
    const messageId = composer.result?.roll ? composer.result.damageMessageId : composer.area?.damage?.messageId;
    this.#applying.add(id);
    try {
      if (ownsTarget(id)) await applyRoll({ roll, tokenDocument: token.document, multiplier, message: game.messages?.get?.(messageId) ?? null });
      else if (!await requestApply({ messageId, tokenId: id, multiplier })) {
        ui.notifications?.warn?.(game.i18n.localize(game.users?.activeGM ? "ARCHUD.ActionHud.DnD.ApplyNoAnswer" : "ARCHUD.ActionHud.DnD.ApplyNoGm"));
        return;
      }
    } catch (error) {
      console.error(`${MODULE_ID} | Couldn't apply the damage to ${token.name}`, error);
      return;
    } finally {
      this.#applying.delete(id);
    }
    if (composer.result?.roll) composer.applied = { ...(composer.applied ?? {}), [id]: kind };
    else composer.area = { ...(composer.area ?? {}), applied: { ...(composer.area?.applied ?? {}), [id]: kind } };
    this.render({ parts: ["main", "target"] });
  }

  /* ---------- incoming damage ---------- */

  /**
   * The flag and card for the hits waiting on the hero (incoming.mjs). A flag slides out when a hit first shows; the
   * card closes by itself if its hit was applied some other way.
   */
  #incomingContext(options = {}) {
    const actor = this.actor;
    const pending = actor?.flags?.[MODULE_ID]?.incoming ?? {};
    for (const id of this.#incomingHidden) if (!pending[id]) this.#incomingHidden.delete(id);
    const drawn = options.parts ? options.parts.includes("hero") : true;
    let view = incomingView(actor, { open: this.state.incomingOpen, hidden: this.#incomingHidden });
    if (view?.open && view.id !== this.state.incomingId) {
      this.state.incomingOpen = false;
      view = incomingView(actor, { hidden: this.#incomingHidden });
    }
    if (!view) {
      Object.assign(this.state, { incomingOpen: false, incomingId: "" });
      if (drawn) this.#incomingShown = "";
      return null;
    }
    view.enter = drawn && !view.open && view.id !== this.#incomingShown;
    if (drawn) this.#incomingShown = view.id;
    return view;
  }

  /** Slide the flag or the card back under the portrait before the render that takes it away. */
  async #tuckIncoming(selector) {
    const element = this.element?.querySelector(selector);
    if (!element || reducedMotion() || typeof element.animate !== "function") return;
    await element.animate([{ transform: "translateX(0)" }, { transform: "translateX(-100%)" }],
      { duration: selector === ".ah-inc-flag" ? 140 : 200, easing: "cubic-bezier(0.5, 0, 0.8, 0.5)", fill: "forwards" }).finished.catch(() => {});
  }

  /**
   * The flag: it slides back under the portrait and the card slides out in its place.
   * @this {ArcHud}
   */
  static async #onOpenIncoming(event, target) {
    event?.stopPropagation?.();
    const id = target.dataset.id;
    if (!id) return;
    await this.#tuckIncoming(".ah-inc-flag");
    Object.assign(this.state, { incomingOpen: true, incomingId: id });
    this.#play("incoming");
    this.render({ parts: ["hero"] });
  }

  /** Back to the flag without taking the hit. */
  async closeIncoming() {
    if (!this.state.incomingOpen) return false;
    await this.#tuckIncoming(".ah-inc-card");
    Object.assign(this.state, { incomingOpen: false });
    this.#incomingShown = "";
    this.render({ parts: ["hero"] });
    return true;
  }

  /** @this {ArcHud} */
  static async #onCloseIncoming(event) {
    event?.stopPropagation?.();
    await this.closeIncoming();
  }

  /**
   * Damage, Half or Double on the card: it slides back under the portrait and dnd5e applies the hit.
   * @this {ArcHud}
   */
  static async #onApplyIncoming(event, target) {
    event?.stopPropagation?.();
    const id = this.state.incomingId;
    const key = `incoming:${id}`;
    if (!id || this.#applying.has(key)) return;
    const multiplier = Number(target.dataset.multiplier ?? 1);
    this.#applying.add(key);
    try {
      await this.#tuckIncoming(".ah-inc-card");
      this.#incomingHidden.add(id);
      Object.assign(this.state, { incomingOpen: false });
      this.render({ parts: ["hero"] });
      if (!await applyIncoming(this.actor, id, { multiplier })) throw new Error("not applied");
    } catch (error) {
      console.error(`${MODULE_ID} | Couldn't apply the incoming damage`, error);
      this.#incomingHidden.delete(id);
      this.#incomingShown = "";
      ui.notifications?.warn?.(game.i18n.localize("ARCHUD.ActionHud.Incoming.Failed"));
      this.render({ parts: ["hero"] });
    } finally {
      this.#applying.delete(key);
    }
  }

  /* ---------- the GM's damage queue ---------- */

  /** Every hit waiting in the scene, for the GM; null for players. */
  #damageQueue() {
    if (!game.user?.isGM) return null;
    const rows = queueEntries({});
    const waiting = new Set(rows.map(row => row.id));
    for (const id of this.#queueHidden) if (!waiting.has(id)) this.#queueHidden.delete(id);
    return rows.filter(row => !this.#queueHidden.has(row.id));
  }

  #queuedActor(target) {
    const ref = target?.dataset?.actor;
    if (!ref) return null;
    try { return fromUuidSync(ref) ?? null; } catch { return null; }
  }

  /**
   * Damage, Half or Double on a row of the damage queue: the hit is applied to the creature it hit.
   * @this {ArcHud}
   */
  static async #onApplyQueued(event, target) {
    event?.stopPropagation?.();
    const id = target.dataset.messageId;
    const actor = this.#queuedActor(target);
    const key = `queue:${id}`;
    if (!id || !actor || this.#applying.has(key)) return;
    const multiplier = Number(target.dataset.multiplier ?? 1);
    this.#applying.add(key);
    this.#queueHidden.add(id);
    this.render({ parts: ["main", "rail"] });
    try {
      if (!await applyIncoming(actor, id, { multiplier })) throw new Error("not applied");
    } catch (error) {
      console.error(`${MODULE_ID} | Couldn't apply the queued damage`, error);
      this.#queueHidden.delete(id);
      ui.notifications?.warn?.(game.i18n.localize("ARCHUD.ActionHud.Incoming.Failed"));
      this.render({ parts: ["main", "rail"] });
    } finally {
      this.#applying.delete(key);
    }
  }

  /**
   * Take a hit off the queue (and off its creature's flag) without applying it.
   * @this {ArcHud}
   */
  static async #onDismissQueued(event, target) {
    event?.stopPropagation?.();
    const id = target.dataset.messageId;
    const actor = this.#queuedActor(target);
    if (!id || !actor) return;
    this.#queueHidden.add(id);
    this.render({ parts: ["main", "rail"] });
    if (!await dismissIncoming(actor, id)) {
      this.#queueHidden.delete(id);
      this.render({ parts: ["main", "rail"] });
    }
  }

  /**
   * The result card's Heroic Inspiration button: the attack or check is rolled again and the new result replaces the old
   * one on the card; it isn't another action, so it takes nothing of the turn.
   * @this {ArcHud}
   */
  static async #onHeroReroll(event) {
    event?.stopPropagation?.();
    const composer = this.#outcomeState();
    const old = composer.result ?? composer.check ?? null;
    if (!old?.messageId) return;
    const again = await asHud(() => rerollWithInspiration(old.messageId, this.actor));
    if (!again) return this.render({ parts: ["main", "hero"] });
    if (composer.result) {
      const token = old.tokenId ? canvas?.tokens?.get?.(old.tokenId) ?? null : null;
      composer.result = { ...strikeResult(again.roll, again.message, { token, mode: old.mode, offhand: old.offhand, usageId: old.usageId, activityId: old.activityId }), tokenId: old.tokenId };
      composer.applied = {};
      // the new result is the one that counts: a hit rolls its damage
      const action = this.#action(composer.actionId) ?? (composer.actionId ? await findHudAction(this.actor, composer.actionId) : null);
      await this.#damageOnHit(composer, action, this.state.mid === "composer" ? this.#picks() : {});
      if (old.tokenId && this.state.mid === "composer") composer.results = { ...(composer.results ?? {}), [old.tokenId]: composer.result };
    } else {
      composer.check = checkResult(again.roll, again.message, { dc: old.dc, secret: old.secret }) ?? old;
    }
    this.render({ parts: ["main", "hero", "target"] });
  }

  /**
   * Heroic Inspiration on the portrait: a click gives it or takes it away.
   * @this {ArcHud}
   */
  static async #onToggleInspiration() {
    if (this.actor?.type !== "character" || !this.actor.isOwner) return;
    await this.actor.update({ "system.attributes.inspiration": !this.actor.system?.attributes?.inspiration });
  }

  /**
   * A legendary creature turns its last failed save into a success; without one to change, it spends a resistance.
   * @this {ArcHud}
   */
  static async #onLegendaryResistance() {
    const actor = this.actor;
    if (!actor?.isOwner || !legendary(actor).resistances?.value) return;
    const failed = [...(game.messages?.contents ?? [])].slice(-40).reverse().find(message => message.type === "save" && message.system?.canResist && message.getAssociatedActor?.() === actor);
    if (failed && typeof actor.system?.resistSave === "function") await actor.system.resistSave(failed);
    else await actor.update({ "system.resources.legres.spent": (Number(actor.system?.resources?.legres?.spent) || 0) + 1 });
    this.render({ parts: ["hero", "main"] });
  }

  /**
   * Place the area the spell or ability covers (a Template Region, with dnd5e's own placement), then target the
   * creatures inside it.
   * @this {ArcHud}
   */
  static async #onPlaceArea() {
    const composer = this.state.composer;
    const action = this.#action(composer.actionId);
    const activity = action ? activityAt(action.ownerActor ?? this.actor, action, this.#picks()) : null;
    if (!activity) return;
    const previous = composer.area?.regions ?? [];
    const regions = await placeActivityArea(activity);
    if (!regions) return this.render({ parts: ["main"] });
    const ids = regions.map(region => region.id).filter(Boolean);
    for (const id of previous) if (!ids.includes(id)) await canvas?.scene?.regions?.get?.(id)?.delete?.();
    composer.area = { ...(composer.area ?? {}), regions: ids };
    // Give Foundry a moment to work out which tokens the region covers, then target them.
    await new Promise(resolve => setTimeout(resolve, 50));
    await targetTokens(regionTokens(ids));
    this.render({ parts: ["main", "target"] });
  }

  /** @this {ArcHud} */
  static async #onRemoveArea() {
    const area = this.state.composer.area;
    for (const id of area?.regions ?? []) await canvas?.scene?.regions?.get?.(id)?.delete?.();
    if (area) area.regions = [];
    this.render({ parts: ["main", "target"] });
  }

  /** @this {ArcHud} */
  static async #onRollSpellDamage() {
    const composer = this.state.composer;
    const action = this.#action(composer.actionId);
    const area = composer.area ?? {};
    const activity = action ? activityAt(action.ownerActor ?? this.actor, action, area.picks ?? this.#picks()) : null;
    if (!activity) return;
    const tokens = area.regions?.length ? regionTokens(area.regions) : useTargets(action.ownerActor ?? this.actor, activity, this.#targets());
    const rolled = await asHud(() => rollActivityDamage(activity, { usageId: area.usageId ?? "", tokens, selections: this.#picks() }));
    if (!rolled?.roll) return;
    composer.area = { ...(composer.area ?? {}), damage: { roll: rolled.roll, messageId: rolled.message?.id ?? null, ...damageSummary(rolled.roll), detail: await damageDetail(rolled.roll) } };
    this.render({ parts: ["main"] });
  }

  /**
   * A target's save: the GM (or its owner) rolls it with its best ability if it hasn't been rolled; after that a click
   * corrects it.
   * @this {ArcHud}
   */
  static async #onSaveCycle(event, target) {
    event?.stopPropagation?.();
    const composer = this.state.composer;
    const id = target.dataset.tokenId;
    const card = this.#context?.composer?.out?.cards?.find(entry => entry.id === id);
    const token = canvas?.tokens?.get?.(id) ?? (this.#context?.tokens ?? []).find(entry => entry.id === id);
    const action = this.#action(composer.actionId);
    const owner = action?.ownerActor ?? this.actor;
    const entry = action?.kind === "system-action" ? standardAction(action.actionSlug) : null;
    const activity = action && !entry?.save ? activityAt(owner, action, composer.area?.picks ?? this.#picks()) : null;
    const save = entry?.save ? { abilities: entry.save.abilities, dc: unarmedDC(owner) } : activity ? saveOf(activity) : null;
    const current = card?.degCls?.split(" ").pop() ?? (target.dataset.degree || "none");
    if ((!current || current === "none") && token?.actor?.isOwner && save) {
      await rollTargetSave(token, bestSave(token.actor, save.abilities), save.dc, { usageId: composer.area?.usageId ?? "", activity });
      return this.render({ parts: ["main"] });
    }
    const next = DEGREES[(DEGREES.indexOf(current) + 1 + DEGREES.length) % DEGREES.length] ?? "f";
    composer.area = { ...(composer.area ?? {}), saves: { ...(composer.area?.saves ?? {}), [id]: next } };
    this.render({ parts: ["main"] });
  }

  /**
   * One of several targets: the target column shows that creature.
   * @this {ArcHud}
   */
  static #onFocusTarget(event, target) {
    const id = target.dataset.tokenId;
    this.state.focusTokenId = this.state.focusTokenId === id && !this.#context?.composer?.out?.cards?.length ? null : id;
    this.render({ parts: ["main", "target"] });
  }

  /** @this {ArcHud} */
  static #onUnfocusTarget() {
    this.state.focusTokenId = null;
    this.render({ parts: ["main", "target"] });
  }

  /** @this {ArcHud} */
  static async #onClearTargets() {
    await targetTokens([]);
    this.state.focusTokenId = null;
    this.render({ parts: ["main", "target"] });
  }

  /* ---------- at 0 Hit Points: the death saving throw ---------- */

  /** @this {ArcHud} */
  static async #onRollDeathSave(event) {
    const actor = this.actor;
    if (!dyingState(actor) || this.#recovering) return;
    this.#recovering = true;
    try {
      const { config } = rollKeys(event);
      const result = await rollDeathSave(actor, config);
      if (result) this.state.recovery = result;
    } finally {
      this.#recovering = false;
    }
    this.render({ parts: ["hero", "main"] });
  }

  /** @this {ArcHud} */
  static async #onAddToPlan() {
    const id = this.#context?.composer?.actionId ?? this.state.composer.actionId;
    await prepareHudAction(this.actor, id, this.#picks(), this.state.targetTokens ?? []);
    ui.notifications.info(game.i18n.format("ARCHUD.Notifications.NameIsPreparedForYourTurn", { name: this.#action(id)?.name ?? "" }));
    this.render({ parts: ["main", "rail"] });
  }

  /** @this {ArcHud} */
  static #onHold() {
    this.state.composer.holding = true;
    this.render({ parts: ["main"] });
  }

  /** @this {ArcHud} */
  static #onCancelHold() {
    this.state.composer.holding = false;
    this.render({ parts: ["main"] });
  }

  /** @this {ArcHud} */
  static async #onConfirmHold() {
    const composer = this.state.composer;
    const action = this.#action(this.#context?.composer?.actionId ?? composer.actionId);
    if (!action) return;
    const { holdTrigger, as, ...selections } = this.#picks();
    const held = await holdHudAction(this.actor, action, { selections, trigger: holdTrigger });
    if (!held) return ui.notifications.warn(game.i18n.localize("ARCHUD.ActionHud.Hold.CannotAfford"));
    this.#closeComposer();
    this.render({ parts: ["rail"] });
  }

  /** @this {ArcHud} */
  static async #onFireHeld(event, target) {
    const held = getHeldActions(this.actor).find(entry => entry.id === target.dataset.heldId);
    const action = this.#action(held?.actionId);
    if (!action) return ui.notifications.warn(game.i18n.localize("ARCHUD.ActionHud.Held.Gone"));
    // It opens as it was readied, so its result, damage and saves show where any action's do.
    await this.#openComposer({ kind: "action", actionId: action.id, selections: { ...held.selections } });
    const result = await this.#useInComposer(action, held.selections, options => fireHeldAction(this.actor, held.id, options), { event, placed: false });
    if (result?.success) return;
    if (result?.reason && !result.availability) ui.notifications.warn(result.reason);
    this.#openComposer({ kind: "held" });
  }

  /** @this {ArcHud} */
  static async #onDropHeld(event, target) {
    await dropHeldAction(this.actor, target.dataset.heldId);
    this.render({ parts: ["main", "rail"] });
  }

  /* ---------- conditions: the hover card and the Conditions view ---------- */

  #conditionToken() {
    const id = this.state.focusTokenId;
    return (id && globalThis.canvas?.tokens?.get?.(id)) || this.#targetToken();
  }

  #conditionActor(subject) {
    if (subject !== "target") return this.actor;
    const fromComposer = this.state.composer?.kind === "conditions" && this.state.composer.tokenId ? globalThis.canvas?.tokens?.get?.(this.state.composer.tokenId) : null;
    const token = fromComposer ?? this.#conditionToken();
    return token?.actor ?? token?.document?.actor ?? null;
  }

  #scheduleHideCard() {
    clearTimeout(this.#cardTimer);
    this.#cardTimer = setTimeout(() => this.#hideConditionCard(), 260);
  }

  #hideConditionCard() {
    clearTimeout(this.#cardTimer);
    this.#card?.remove();
    this.#card = null;
    this.#cardKeep = null;
  }

  #showConditionCard(icon, section) {
    clearTimeout(this.#cardTimer);
    const id = icon.dataset.conditionId;
    const subject = icon.dataset.subject || "self";
    if (this.#card?.isConnected && this.#card.dataset.conditionId === id) return;
    const actor = this.#conditionActor(subject);
    const held = concentration(actor).find(entry => entry.id === id) ?? null;
    const found = held ? { ...held, slug: "concentrating", value: null, own: true } : activeConditions(actor).find(entry => entry.id === id);
    if (!found) return;
    this.#card?.remove();
    const esc = text => String(text ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
    // Exhaustion has levels; a status another effect brings (Paralyzed is also Incapacitated) is shown, not edited.
    const value = found.slug === "exhaustion" ? found.value : null;
    const name = found.name;
    const canEdit = Boolean(actor.isOwner && (found.own || actor.effects?.get?.(id)));
    const L = key => game.i18n.localize(`ARCHUD.ActionHud.DnD.Conditions.${key}`);
    const attrs = `data-subject="${subject}" data-condition-id="${esc(id)}"`;
    const step = value === null ? "" : canEdit
      ? `<span class="pt-cstep"><button type="button" data-action="condStep" ${attrs} data-delta="-1" aria-label="${esc(L("Lower"))}">−</button><b>${value}</b><button type="button" data-action="condStep" ${attrs} data-delta="1" aria-label="${esc(L("Raise"))}">+</button></span>`
      : `<b class="pt-cval">${value}</b>`;
    const card = document.createElement("div");
    card.className = `pt-ccard ${subject === "target" ? "left" : ""}`;
    card.dataset.conditionId = id;
    card.innerHTML = `<header><img src="${esc(found.img)}" alt=""><strong>${esc(name)}</strong>${step}</header>`
      + (held ? `<p class="pt-ccon">${esc(game.i18n.localize("ARCHUD.ActionHud.DnD.ConcentratingOn"))}</p>` : "") + `<div class="pt-cctext"></div>`
      + `<footer><button type="button" class="pt-ccbtn" data-action="openConditions" ${attrs}><i class="fa-solid fa-list"></i>${esc(game.i18n.localize("ARCHUD.ActionHud.DnD.Conditions.Title"))}</button>`
      + `<button type="button" class="pt-ccbtn" data-action="condChat" ${attrs}><i class="fa-solid fa-comment"></i>${esc(L("Chat"))}</button>`
      + `<span class="ah-sp"></span>${canEdit ? `<button type="button" class="pt-ccbtn" data-action="condRemove" ${attrs}><i class="fa-solid fa-xmark"></i>${esc(held ? game.i18n.localize("ARCHUD.ActionHud.DnD.EndConcentration") : L("Remove"))}</button>` : ""}</footer>`;
    const write = () => {
      card.querySelector(".pt-cctext").innerHTML = conditionText(actor, found).map(block => block.rule ? "" : [block.label || block.head ? `<b>${esc(block.label || block.head)}</b>` : "", esc(block.parts?.map(part => part.text).join("") ?? "")].filter(Boolean).join(" ")).filter(Boolean).map(text => `<p>${text}</p>`).join("");
    };
    write();
    section.append(card);
    this.#placeConditionCard(card, icon, section, subject);
    // Rules text from a compendium arrives a moment after it's first asked for.
    const settle = async () => {
      while (textsPending()) {
        await textsRead();
        if (!card.isConnected) return;
        write();
        if (icon.isConnected) this.#placeConditionCard(card, icon, section, subject);
      }
    };
    void settle();
    this.#card = card;
    this.#cardKeep = { part: section.dataset.applicationPart ?? (subject === "target" ? "target" : "hero"), id };
  }

  /** Beside the portrait, level with the icon, but never past the screen's edge. The HUD is scaled: in its own pixels. */
  #placeConditionCard(card, icon, section, subject) {
    const scale = (this.element?.getBoundingClientRect().width || 1) / (this.element?.offsetWidth || 1) || 1;
    const sectionBox = section.getBoundingClientRect();
    const art = icon.closest(".ah-art")?.getBoundingClientRect() ?? icon.getBoundingClientRect();
    const place = conditionCardPlace({
      side: subject === "target" ? "left" : "right", scale, sectionTop: sectionBox.top, sectionLeft: sectionBox.left,
      iconTop: icon.getBoundingClientRect().top, artLeft: art.left, artRight: art.right,
      cardWidth: card.offsetWidth, cardHeight: card.offsetHeight, viewHeight: globalThis.innerHeight || document.documentElement.clientHeight
    });
    card.style.top = `${place.top}px`;
    card.style.left = `${place.left}px`;
  }

  /** @this {ArcHud} */
  static #onOpenConditions(event, target) {
    const subject = target.dataset.subject || "self";
    this.#hideConditionCard();
    const token = subject === "target" ? this.#conditionToken() : null;
    if (this.state.mid === "composer" && this.state.composer.kind === "conditions" && this.state.composer.subject === subject) return this.#closeComposer();
    this.#openComposer({ kind: "conditions", subject, tokenId: token?.id ?? "", conditionId: target.dataset.conditionId ?? "" });
  }

  /** @this {ArcHud} */
  static async #onCondStep(event, target) {
    const actor = this.#conditionActor(target.dataset.subject);
    if (!actor?.isOwner) return;
    const level = Number(actor.system?.attributes?.exhaustion) || 0;
    const most = Number(CONFIG.DND5E?.conditionTypes?.exhaustion?.levels) || 6;
    await actor.update({ "system.attributes.exhaustion": Math.max(0, Math.min(most, level + (Number(target.dataset.delta) || 0))) });
    this.render();
  }

  /** A condition goes, an effect is ended, concentration stops. @this {ArcHud} */
  static async #onCondRemove(event, target) {
    const actor = this.#conditionActor(target.dataset.subject);
    const id = target.dataset.conditionId;
    if (!actor?.isOwner || !id) return;
    this.#hideConditionCard();
    const found = activeConditions(actor).find(entry => entry.id === id);
    if (concentration(actor).some(entry => entry.id === id)) await actor.endConcentration?.(actor.effects?.get?.(id) ?? id);
    else if (found?.slug === "exhaustion") await actor.update({ "system.attributes.exhaustion": 0 });
    else if (found?.own && found.slug) await actor.toggleStatusEffect?.(found.slug, { active: false });
    else await actor.effects?.get?.(id)?.delete?.();
    this.render();
  }

  /** @this {ArcHud} */
  static async #onCondAdd(event, target) {
    const actor = this.#conditionActor(target.dataset.subject);
    const slug = this.element?.querySelector("[data-hud-addcond]")?.value;
    if (!slug || !actor?.isOwner) return;
    await actor.toggleStatusEffect?.(slug, { active: true });
    this.render();
  }

  /** @this {ArcHud} */
  static async #onCondChat(event, target) {
    const actor = this.#conditionActor(target.dataset.subject);
    const id = target.dataset.conditionId;
    const found = activeConditions(actor).find(entry => entry.id === id) ?? concentration(actor).find(entry => entry.id === id);
    if (!found) return;
    const page = conditionReference(found.slug) || (found.item ?? effectItem(actor.effects?.get?.(id)))?.uuid;
    const name = foundry.utils.escapeHTML?.(found.name) ?? found.name;
    const Message = globalThis.ChatMessage?.implementation ?? ChatMessage;
    await Message.create({ speaker: Message.getSpeaker({ actor }), content: `<p><strong>${page ? `@UUID[${page}]{${name}}` : name}</strong></p>` });
  }

  /* ---------- plan, history, held ---------- */

  /** @this {ArcHud} */
  static #onOpenList(event, target) {
    const kind = target.dataset.list;
    if (this.state.mid === "composer" && this.state.composer.kind === kind) return this.#closeComposer();
    this.#openComposer({ kind });
  }

  /** @this {ArcHud} */
  static #onSelectHistory(event, target) {
    const selection = new Set(this.state.composer.historySelection);
    const index = target.dataset.index;
    if (selection.has(index)) selection.delete(index); else selection.add(index);
    this.state.composer.historySelection = [...selection];
    this.render({ parts: ["main"] });
  }

  /** @this {ArcHud} */
  static async #onUndoTo(event, target) {
    const result = await undoHudActionsThrough(this.actor, target.dataset.index);
    if (!result.success) ui.notifications.warn(result.reason);
    ArcHud.#noteRevertedDamage(result.reverted);
    this.render({ parts: ["main", "hero", "rail"] });
  }

  /** @this {ArcHud} */
  static async #onUndoLast() {
    if (this.state.composer) this.state.composer.endMenu = false;
    const result = await undoLastHudAction(this.actor);
    if (result.success) ui.notifications.info(game.i18n.format("ARCHUD.Notifications.ActionNameWasUndone", { actionName: result.actionName }));
    else ui.notifications.warn(result.reason);
    ArcHud.#noteRevertedDamage(result.reverted);
    this.render({ parts: ["main", "hero", "rail"] });
  }

  /** The creatures an undo took damage back from. */
  static #noteRevertedDamage(names) {
    if (names?.length) ui.notifications.info(game.i18n.format("ARCHUD.Notifications.DamageUndone", { names: names.join(", ") }));
  }

  /**
   * The macro's Run: as clicking it on the hotbar would, for this character; the composer closes so its steps show on the HUD.
   * @this {ArcHud}
   */
  static async #onRunMacro(event) {
    const id = this.state.composer.macroId;
    const action = this.#action(`macro:${id}`);
    await this.#closeComposer();
    if (action) return this.#execute(action, { event });
    const macro = game.macros?.get?.(id);
    return macro?.execute?.({ actor: this.actor, token: this.actor?.getActiveTokens?.()?.[0] ?? null });
  }

  /**
   * The macro's Sheet: Foundry's own macro window (name, picture, script).
   * @this {ArcHud}
   */
  static #onEditMacro() {
    game.macros?.get?.(this.state.composer.macroId)?.sheet?.render?.(true);
  }

  /* --------- a macro's edit mode ---------- */

  /** The step whose choices are open in edit mode, if any: picks, the roll toggles and the rank go to it, not to the composer. */
  #editingStep() {
    const edit = this.state.composer.kind === "macro" ? this.state.composer.macroEdit : null;
    return edit && !edit.adding && Number.isInteger(edit.pick) ? edit.steps[edit.pick] ?? null : null;
  }

  #macroEditState() {
    return this.state.composer.kind === "macro" ? this.state.composer.macroEdit ?? null : null;
  }

  /**
   * Edit (the pen beside Sheet): the steps as a draft; Save writes them, Cancel (or the pen again) drops them.
   * @this {ArcHud}
   */
  static #onMacroEdit() {
    const composer = this.state.composer;
    if (composer.macroEdit) return ArcHud.#onMacroCancel.call(this);
    const history = game.macros?.get?.(composer.macroId)?.flags?.[MODULE_ID]?.history;
    if (!Array.isArray(history?.steps)) return;
    composer.macroEdit = { steps: foundry.utils.deepClone(history.steps), pick: null, adding: false, kind: "all", query: "" };
    this.render({ parts: ["main"] });
  }

  /** @this {ArcHud} */
  static #onMacroCancel() {
    this.state.composer.macroEdit = null;
    this.render({ parts: ["main"] });
  }

  /** @this {ArcHud} */
  static async #onMacroSave() {
    const composer = this.state.composer;
    const edit = composer.macroEdit;
    const macro = game.macros?.get?.(composer.macroId);
    if (!edit || !macro || !edit.steps.length) return;
    await saveMacroSteps(macro, edit.steps);
    composer.macroEdit = null;
    this.render({ parts: ["main", "rail"] });
  }

  /**
   * A step clicked: its choices open beside the list; clicking it again goes back to the table.
   * @this {ArcHud}
   */
  static #onMacroPick(event, target) {
    const edit = this.#macroEditState();
    if (!edit || Date.now() - this.#mcDraggedAt < 400) return;
    const index = Number(target.dataset.index);
    edit.adding = false;
    edit.pick = edit.pick === index ? null : index;
    this.#mcReveal = edit.pick !== null;
    this.render({ parts: ["main"] });
  }

  /** @this {ArcHud} */
  static #onMacroRemove(event, target) {
    const edit = this.#macroEditState();
    if (!edit) return;
    const index = Number(target.dataset.index);
    edit.steps.splice(index, 1);
    if (edit.pick === index) edit.pick = null;
    else if (Number.isInteger(edit.pick) && edit.pick > index) edit.pick -= 1;
    this.render({ parts: ["main"] });
  }

  /** @this {ArcHud} */
  static #onMacroNew() {
    const edit = this.#macroEditState();
    if (!edit) return;
    Object.assign(edit, { adding: true, pick: null, query: "" });
    this.#mcReveal = true;  // New's dashed step at the end of the list
    this.render({ parts: ["main"] });
  }

  /** @this {ArcHud} */
  static #onMacroKind(event, target) {
    const edit = this.#macroEditState();
    if (!edit) return;
    edit.kind = target.dataset.kind || "all";
    this.render({ parts: ["main"] });
  }

  /**
   * New: the action clicked joins the end with the choices it was last used with, and opens.
   * @this {ArcHud}
   */
  static #onMacroAdd(event, target) {
    const edit = this.#macroEditState();
    const action = this.#action(target.dataset.actionId);
    if (!edit || !action) return;
    const prefs = getHudPreferences(this.actor);
    edit.steps.push(stepOf(action, rememberedSelections(prefs.remembered?.[action.id], action.id)));
    Object.assign(edit, { adding: false, pick: edit.steps.length - 1, query: "" });
    this.#mcReveal = true;
    this.render({ parts: ["main"] });
  }

  /**
   * Move a step (what a drag ends in; data-from / data-to).
   * @this {ArcHud}
   */
  static #onMacroMove(event, target) {
    const edit = this.#macroEditState();
    if (!edit) return;
    edit.pick = moveStep(edit.steps, Number(target.dataset.from), Number(target.dataset.to), Number.isInteger(edit.pick) ? edit.pick : null);
    this.render({ parts: ["main"] });
  }

  #mcDraggedAt = 0;
  #mcSearchFocused = false;
  #mcReveal = false;

  /**
   * Drag a step's row. The whole row lifts and follows the pointer, the others make room around an empty slot where it
   * will land, and the list scrolls when the pointer nears its top or bottom.
   */
  #dragStep(event, list) {
    const row = event.target.closest?.("[data-mc-step]");
    if (!row || event.button !== 0 || event.target.closest("button, input, select, a")) return;
    const edit = this.#macroEditState();
    if (!edit || edit.steps.length < 2) return;
    const from = Number(row.dataset.mcStep);
    const scroller = list.closest("[data-mc-scroll]") ?? list;
    const startY = event.clientY;
    let float = null, grab = 0, scale = 1, frame = 0, lastY = startY;
    const others = () => [...list.querySelectorAll("[data-mc-step]")].filter(entry => entry !== row);
    const place = () => {
      const host = list.getBoundingClientRect();
      float.style.top = `${(lastY - host.top) / scale - grab}px`;
      // the slot goes before the first row whose middle is below the pointer
      const next = others().find(entry => { const box = entry.getBoundingClientRect(); return lastY < box.top + box.height / 2; });
      const parent = row.parentElement;
      if (next) { if (row.nextElementSibling !== next) parent.insertBefore(row, next); }
      else {
        const last = others().at(-1);
        if (last && last.nextElementSibling !== row) last.after(row);
      }
    };
    const scroll = () => {
      const box = scroller.getBoundingClientRect();
      const edge = 28 * scale;
      const step = lastY < box.top + edge ? -6 : lastY > box.bottom - edge ? 6 : 0;
      if (step) { scroller.scrollTop += step; place(); }
      frame = requestAnimationFrame(scroll);
    };
    const begin = () => {
      const box = row.getBoundingClientRect();
      scale = box.width / (row.offsetWidth || box.width) || 1;
      grab = (startY - box.top) / scale;
      if (row.tagName === "TR") {
        float = document.createElement("table");
        float.className = row.closest("table").className;
        float.append(document.createElement("tbody"));
        float.tBodies[0].append(row.cloneNode(true));
      } else float = row.cloneNode(true);
      float.classList.add("pt-mfloat");
      float.style.width = `${row.offsetWidth}px`;
      float.style.left = `${row.offsetLeft}px`;
      list.append(float);
      row.classList.add("pt-mslot");
      list.classList.add("dragging");
      frame = requestAnimationFrame(scroll);
    };
    const move = moved => {
      lastY = moved.clientY;
      if (!float) {
        if (Math.abs(lastY - startY) < 5) return;
        begin();
      }
      moved.preventDefault();
      place();
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      cancelAnimationFrame(frame);
      if (!float) return;
      const to = [...list.querySelectorAll("[data-mc-step]")].filter(entry => !entry.classList.contains("pt-mfloat") && !entry.closest(".pt-mfloat")).indexOf(row);
      float.remove();
      row.classList.remove("pt-mslot");
      list.classList.remove("dragging");
      this.#mcDraggedAt = Date.now();
      edit.pick = moveStep(edit.steps, from, to, Number.isInteger(edit.pick) ? edit.pick : null);
      this.render({ parts: ["main"] });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  /**
   * The picked steps as a Foundry macro: in your macros and on the hotbar.
   * @this {ArcHud}
   */
  static async #onSaveMacro() {
    const history = getHudUndoHistory(this.actor);
    const chosen = this.state.composer.historySelection.map(Number).sort((a, b) => a - b).map(index => history[index]).filter(record => record?.actionId);
    if (!chosen.length) return;
    const prefs = getHudPreferences(this.actor);
    const remembered = Object.fromEntries(chosen.map(record => [record.actionId, rememberedSelections(prefs.remembered?.[record.actionId], record.actionId)]));
    const made = await createHistoryMacro(this.actor, chosen, { actions: this.#context?.actions ?? [], remembered });
    if (!made) return;
    ui.notifications.info(game.i18n.format("ARCHUD.ActionHud.History.Saved", { name: made.macro.name }));
    this.state.composer.historySelection = [];
    this.render({ parts: ["main", "rail"] });
  }

  /** @this {ArcHud} */
  static async #onRemovePlanned(event, target) {
    await removePreparedHudAction(this.actor, target.dataset.plannedId);
    this.render({ parts: ["main", "rail"] });
  }

  /** @this {ArcHud} */
  static async #onClearPlan() {
    for (const entry of this.#context?.planned ?? []) await removePreparedHudAction(this.actor, entry.id);
    this.render({ parts: ["main", "rail"] });
  }

  /** @this {ArcHud} */
  static async #onRunPlan(event) {
    for (const entry of [...(this.#context?.planned ?? [])]) {
      // the creatures it was planned against become the targets again, so the spell's or action's card, and whatever
      // acts on its targets, sees them
      const planned = plannedTokens(entry);
      if (planned.length) await targetTokens(planned);
      const result = await executeHudAction(this.actor, entry.actionId, { selections: entry.selections, targetToken: planned[0] ?? this.#targetToken(), event });
      if (!result.success) break;
      await rollDamageAfterStrike(this.actor, result.action, result, entry.selections ?? {});
      await removePreparedHudAction(this.actor, entry.id);
    }
    this.render({ parts: ["main", "hero", "rail"] });
  }

  /* ---------- the GM's creature panel ---------- */

  #crScroll = 0;
  #crPicked = false;
  /** The row the suggestion just brought you to, and until when the footer's button (now under the pointer) waits. */
  #crLanding = "";
  #crGoHold = 0;

  /** @this {ArcHud} */
  static #onCrCat(event, target) {
    const cat = target.dataset.cat;
    if (!cat || cat === this.state.cat) return;
    this.state.cat = cat;
    this.state.menuOpen = false;
    this.#crScroll = 0;
    this.render({ parts: ["main"] });
  }

  /**
   * Pick a row (or the suggestion). Picking the picked row again lets it go. the suggestion takes you to its row — its
   * category if the list shows another one, past a search that hides it, scrolled into view with its text open — and
   * nothing is used. The button that takes the suggestion's place ignores clicks for a moment, so a double-click
   * on the suggestion doesn't roll it.
   * @this {ArcHud}
   */
  static #onCrPick(event, target) {
    const id = target?.dataset?.rowId ?? "";
    const fromSuggestion = target?.classList?.contains("sug");
    if (fromSuggestion) {
      const row = this.#context?.creature?.rowsById?.[id];
      if (row?.cat && this.state.cat !== "all" && this.state.cat !== row.cat) this.state.cat = row.cat;
      this.#crLanding = id;
      this.#crGoHold = Date.now() + 700;
    }
    this.state.pick = !fromSuggestion && this.state.pick === id ? "" : id;
    this.#crPicked = Boolean(this.state.pick);
    // another row: the last attack's card goes with the row it belonged to
    if (this.state.crOut?.rowId !== this.state.pick) this.state.crOut = null;
    this.state.menuOpen = false;
    this.render({ parts: ["main"] });
  }

  /**
   * The composer's End turn caret (out of actions): Undo last, and the action that can't be used.
   * @this {ArcHud}
   */
  static #onEndMenu() {
    if (!this.state.composer) return;
    this.state.composer.endMenu = !this.state.composer.endMenu;
    this.render({ parts: ["main"] });
  }

  /** @this {ArcHud} */
  static #onCrMenu() {
    this.state.menuOpen = !this.state.menuOpen;
    this.render({ parts: ["main"] });
  }

  /** @this {ArcHud} */
  static async #onCrMenuPick(event, target) {
    const pick = target.dataset.pick;
    this.state.menuOpen = false;
    if (pick === "endTurn") return ArcHud.#onEndTurn.call(this);
    const row = this.#context?.creature?.rowsById?.[this.state.pick];
    // a character's pick, with its choices: the composer its card opens
    if (pick === "open") return row ? this.#openComposer({ kind: "action", actionId: row.actionId }) : this.render({ parts: ["main"] });
    if (row?.kind === "strike") await this.#creatureDamage(row, pick === "critical" ? "critical" : "damage");
    this.render({ parts: ["main"] });
  }

  /**
   * The footer's button: attack with the picked row (damage follows a hit by itself), or use the picked ability.
   * @this {ArcHud}
   */
  static async #onCrGo() {
    const row = this.#context?.creature?.rowsById?.[this.state.pick];
    if (!row || Date.now() < this.#crGoHold) return;
    this.state.menuOpen = false;
    if (this.#context?.creature?.player) return this.#allGo(row);
    if (row.kind === "strike") return this.#creatureStrike(row);
    if (row.kind === "passive") {
      await this.actor.items.get(row.itemId)?.displayCard?.();
      return;
    }
    const action = this.#action(row.actionId) ?? await findHudAction(this.actor, row.actionId);
    if (!action) return;
    // Something with a choice, an area or saves to it opens the composer its card opens.
    if (!row.direct) return this.#openComposer({ kind: "action", actionId: action.id });
    const result = await this.#execute(action, { placed: true });
    const check = result?.success && result.outcome?.check ? checkResult(result.output, result.message, { dc: result.outcome.check.dc }) : null;
    this.state.crOut = check ? { rowId: row.id, actionId: action.id, check } : null;
    if (result?.success && !check) this.state.pick = "";
    this.render({ parts: ["main", "hero", "rail"] });
  }

  /**
   * A character's pick, used from the All tab. An attack rolls with the choices last made for that weapon, and its damage
   * follows a hit; an action with nothing to choose is used and its check shows under it; anything with a choice to make
   * opens the composer its card opens.
   */
  async #allGo(row) {
    const action = this.#action(row.actionId);
    if (!action) return;
    if (action.kind === "command") return this.#command(this.actor, action);
    if (!row.direct) return this.#openComposer({ kind: "action", actionId: action.id });
    const selections = rememberedSelections(getHudPreferences(this.actor).remembered?.[action.id], action.id);
    if (action.kind === "strike") return this.#creatureStrike(row, selections);
    const result = await this.#execute(action, { selections, placed: true });
    const check = result?.success && result.outcome?.check ? checkResult(result.output, result.message, { dc: result.outcome.check.dc }) : null;
    this.state.crOut = check ? { rowId: row.id, actionId: action.id, check } : null;
    this.#crPicked = true;
    this.render({ parts: ["main", "hero", "rail"] });
  }

  async #creatureStrike(row, selections = {}) {
    const action = this.#action(row.actionId) ?? await findHudAction(this.actor, row.actionId);
    if (!action) return;
    const token = this.#targetToken();
    const result = await this.#execute(action, { selections });
    if (!result?.success || !result.output) return this.render({ parts: ["main"] });
    const outcome = strikeResult(result.output, result.message, { token, mode: result.outcome?.mode ?? null, offhand: Boolean(result.outcome?.offhand), usageId: result.usage?.message?.id ?? "" });
    this.state.lastStrike = outcome ? { ...outcome, rowId: row.id } : null;
    // The picked row opens on the result. A hit rolls its damage, a critical hit its critical damage, without another
    // click, and the card shows it with the apply buttons.
    this.state.crOut = outcome ? { rowId: row.id, actionId: action.id, result: outcome, applied: {} } : null;
    this.#crPicked = true;
    if (this.state.crOut) await this.#damageOnHit(this.state.crOut, action, selections);
    this.render({ parts: ["main", "hero", "rail", "target"] });
  }

  /** The menu's Roll damage / Critical damage: for the picked attack, by hand. */
  async #creatureDamage(row, kind) {
    const action = this.#action(row.actionId) ?? await findHudAction(this.actor, row.actionId);
    if (!action) return;
    const last = this.state.lastStrike?.rowId === row.id ? this.state.lastStrike : null;
    const holder = this.state.crOut?.rowId === row.id ? this.state.crOut : { rowId: row.id, actionId: action.id, result: last ?? { degree: null, total: "" }, applied: {} };
    if (await this.#rollDamageInto(holder, action, {}, kind)) { holder.applied = {}; this.state.crOut = holder; this.#crPicked = true; }
  }

  async #creatureFacts(facts, on) {
    if (!game.user.isGM) return;
    if (on) await revealFacts(this.actor, facts);
    else await concealFacts(this.actor, facts);
    this.render({ parts: ["main", "target"] });
  }

  /** @this {ArcHud} */
  static async #onCrFact(event, target) {
    event?.stopPropagation?.();
    if (!game.user.isGM) return;
    await toggleFact(this.actor, target.dataset.fact);
    this.render({ parts: ["main", "target"] });
  }

  /** @this {ArcHud} */
  static #onCrFactsAll(event, target) {
    return this.#creatureFacts([...INTEL_FACT_IDS], target.dataset.on === "1");
  }

  /** @this {ArcHud} */
  static #onCrFactsGroup(event, target) {
    const facts = target.dataset.group === "defenses" ? ["ac", ...SAVE_KEYS] : ["hp", "vulnerabilities", "resistances", "immunities", "conditions"];
    return this.#creatureFacts(facts, target.dataset.on === "1");
  }

  /** @this {ArcHud} */
  static #onCrSheet() {
    this.actor?.sheet?.render(true);
  }

  /** @this {ArcHud} */
  static #onCrItem(event, target) {
    this.actor?.items?.get?.(target.dataset.itemId)?.sheet?.render(true);
  }

  /* ---------- turn ---------- */

  /** @this {ArcHud} */
  static async #onEndTurn() {
    if (this.state.composer) this.state.composer.endMenu = false;
    const combat = game.combat;
    const combatant = combatantForActor(this.actor, combat);
    if (combat && combatant && combat.combatant?.id === combatant.id) await combat.nextTurn();
    this.render({ parts: ["main", "rail"] });
  }

  /** @this {ArcHud} */
  static async #onUndoEndTurn() {
    if (game.user.isGM) await game.combat?.previousTurn();
    this.render({ parts: ["main", "rail"] });
  }

  /* ---------- right: target and shortcuts ---------- */

  /** @this {ArcHud} */
  static #onOpenTarget() {
    if (this.state.mid === "composer" && this.state.composer.kind === "defenses" && this.state.composer.subject === "target") return this.#closeComposer();
    this.#openComposer({ kind: "defenses", subject: "target" });
  }

  /** @this {ArcHud} */
  static #onSetRtab(event, target) {
    const rtab = target.dataset.rtab === "chat" ? "chat" : "target";
    if (rtab === "target" && this.state.rtab !== "chat") return ArcHud.#onOpenTarget.call(this);
    if (rtab === this.state.rtab) return;
    this.state.rtab = rtab;
    if (rtab === "chat") { this.state.unread = 0; this.#chatToBottom = true; }
    this.#play("chat");
    this.render({ parts: ["target", "rail"] });
  }

  /** @this {ArcHud} */
  static #onToggleChatCard(event, target) {
    const id = target.dataset.messageId ?? "";
    this.state.chatOpenId = this.state.chatOpenId === id ? "" : id;
    this.render({ parts: ["target"] });
  }

  /** @this {ArcHud} */
  static #onChatFullCard(event, target) {
    openFullCard(target.dataset.messageId);
  }

  /** @this {ArcHud} */
  static async #onSendChat() {
    await this.#sendChat();
  }

  /** @this {ArcHud} */
  static async #onSetMessageMode(event, target) {
    await setMessageMode(target.dataset.mode);
    this.render({ parts: ["rail"] });
  }

  /** @this {ArcHud} */
  static #onExportChat() {
    exportChatLog();
  }

  /** @this {ArcHud} */
  static async #onClearChat() {
    await clearChatLog();
  }

  /** A check just resolved: float its outcome over the hero's or the target's portrait. */
  async flyOutcome(message) {
    if (!this.rendered || this.collapsed || (!setting("flyTextHero", true) && !setting("flyTextTarget", true))) return;
    const token = this.#targetToken();
    const fly = rollFlyText(message, { hero: this.actor, target: token?.actor ?? null, targetToken: token });
    if (!fly || !setting(fly.where === "hero" ? "flyTextHero" : "flyTextTarget", true)) return;
    await afterDice(message);
    if (this.rendered) showFlyText(this.element, fly, { scale: this.state.scale || 1 });
  }

  noteChatMessage(message) {
    if (!message || message.visible === false) return;
    if (this.state.rtab !== "chat" && !message.isAuthor) this.state.unread = Math.min(99, (this.state.unread || 0) + 1);
  }

  /** @this {ArcHud} */
  static #onRecall() {
    const id = this.#context?.shortcuts?.recall;
    const action = id ? this.#action(id) : null;
    if (!action) return ui.notifications.warn(game.i18n.localize("ARCHUD.ActionHud.Shortcuts.NoRecall"));
    this.#openComposer({ kind: "action", actionId: action.id });
  }

  /**
   * "Intel": the target's defenses as the party knows them (and the GM's reveal switches).
   * @this {ArcHud}
   */
  static #onScan() {
    if (!this.#context?.shortcuts?.scan) return ui.notifications.warn(game.i18n.localize("ARCHUD.ActionHud.Shortcuts.NoScan"));
    ArcHud.#onOpenTarget.call(this);
  }

  /** @this {ArcHud} */
  static async #onResetIntel() {
    const actor = this.#intelActor();
    if (!actor || !game.user.isGM) return;
    await resetIntel(actor);
    this.render({ parts: ["main", "target"] });
  }

  /** The GM's editor for a fact's value, opened from its mask: the made-up value it holds, else the real one. */
  /** @this {ArcHud} */
  static #onIntelLie(event, target) {
    const actor = this.#intelActor();
    const composer = this.state.composer;
    const fact = target.dataset.fact;
    if (!actor || !composer || !game.user.isGM || !fact) return;
    if (composer.lie?.fact === fact) composer.lie = null;
    else {
      const lies = knownLies(partyKey(null), creatureKey(actor));
      const value = fact in lies ? lies[fact] : factValue(actor, fact);
      composer.lie = { fact, actor: actor.id, draft: Array.isArray(value) ? value.map(entry => ({ ...entry })) : value };
    }
    this.render({ parts: ["main"] });
  }

  /** @this {ArcHud} */
  static #onIntelLieStep(event, target) {
    const lie = this.state.composer?.lie;
    if (!lie) return;
    const step = Number(target.dataset.step) || 0;
    const current = Array.isArray(lie.draft) ? lie.draft[Number(target.dataset.index)]?.value : lie.draft;
    this.#setLieValue(target.dataset.index ?? "", (Number(current) || 0) + step);
    this.render({ parts: ["main"] });
  }

  /** The Intel editor's false value: a number (Hit Points at least 1), or a list's entry. */
  #setLieValue(index, value) {
    const lie = this.state.composer?.lie;
    if (!lie) return;
    if (Array.isArray(lie.draft)) {
      const entry = lie.draft[Number(index)];
      if (entry) entry.value = Math.max(1, value);
    } else lie.draft = Math.max(lie.fact === "hp" ? 1 : -99, value);
  }

  /** @this {ArcHud} */
  static #onIntelLieAdd() {
    const lie = this.state.composer?.lie;
    if (!Array.isArray(lie?.draft)) return;
    const taken = new Set(lie.draft.map(entry => entry.type));
    const pool = lie.fact === "conditions" ? LIE_CONDITIONS : LIE_DAMAGE_TYPES;
    lie.draft.push({ type: pool.find(entry => !taken.has(entry)) ?? pool[0], value: null });
    this.render({ parts: ["main"] });
  }

  /** @this {ArcHud} */
  static #onIntelLieRemove(event, target) {
    const lie = this.state.composer?.lie;
    if (!Array.isArray(lie?.draft)) return;
    lie.draft.splice(Number(target.dataset.index), 1);
    this.render({ parts: ["main"] });
  }

  /** Reveal the fact with the editor's value: false unless it's the real one. */
  /** @this {ArcHud} */
  static async #onIntelLieReveal() {
    const { question, fact, draft } = this.state.composer.lie ?? {};
    await this.#settleLie(actor => question ? answerQuestion(question, { lie: draft }) : setFact(actor, fact, { lie: draft }));
  }

  /** @this {ArcHud} */
  static async #onIntelLieTrue() {
    await this.#settleLie(actor => setFact(actor, this.state.composer.lie.fact, { lie: null }));
  }

  /** @this {ArcHud} */
  static async #onIntelLieForget() {
    await this.#settleLie(actor => concealFacts(actor, [this.state.composer.lie.fact]));
  }

  /* ---------- Study: the player's pick, the GM's questions ---------- */

  /** After this creature's Study check: ask which fact the player wants to know. */
  openAsk({ messageId, target, roller }) {
    if (!this.rendered || !roller || !sameActor(roller, this.actor)) return false;
    // After the HUD's own Study check has finished with its composer.
    const open = () => this.#openComposer({ kind: "ask", messageId, target, pick: null });
    const settle = (tries = 0) => (hudActing() && tries < 50 ? setTimeout(() => settle(tries + 1), 100) : open());
    settle();
    return true;
  }

  #askPresentation() {
    const ref = globalThis.fromUuidSync?.(this.state.composer.target) ?? null;
    const doc = ref?.documentName === "Token" ? ref : null;
    const token = doc?.object ?? (doc ? { actor: doc.actor, document: doc } : null) ?? (ref?.getActiveTokens?.()[0] ?? (ref?.documentName === "Actor" ? { actor: ref, document: { playersCanSeeName: true } } : null));
    return token?.actor ? getTargetIntelPresentation(token, { viewerActor: this.actor, user: game.user }) : null;
  }

  /** @this {ArcHud} */
  static #onAskPick(event, target) {
    if (this.state.composer?.kind !== "ask") return;
    this.state.composer.pick = this.state.composer.pick === target.dataset.fact ? null : target.dataset.fact;
    this.render({ parts: ["main"] });
  }

  /** @this {ArcHud} */
  static async #onAskSend() {
    const composer = this.state.composer;
    if (composer?.kind !== "ask" || !composer.pick) return;
    const { messageId, pick } = composer;
    composer.kind = "";
    await this.#closeComposer();
    sendAsk(messageId, pick);
  }

  /** The GM's Write it: Intel on that creature, the editor open on the fact with a made-up value; Reveal answers. */
  openIntelLie({ tokenId, fact, draft, question }) {
    if (!this.rendered || !game.user.isGM || !canvas?.tokens?.get?.(tokenId)?.actor) return false;
    const actor = canvas.tokens.get(tokenId).actor;
    this.#openComposer({ kind: "defenses", subject: "target", tokenId, lie: { fact, actor: actor.id, draft, question } });
    return true;
  }

  #qdrafts = new Map();

  /** The GM's open questions as rows, each with the made-up value it starts from (kept between renders). */
  #questions() {
    if (!game.user?.isGM) return null;
    const open = openQuestions();
    for (const id of [...this.#qdrafts.keys()]) if (!open.some(message => message.id === id)) this.#qdrafts.delete(id);
    return open.map(message => {
      if (!this.#qdrafts.has(message.id)) this.#qdrafts.set(message.id, questionDraft(questionOf(message)));
      return questionRow(message, this.#qdrafts.get(message.id));
    }).filter(Boolean);
  }

  /** @this {ArcHud} */
  static async #onAnswerQuestion(event, target) {
    await questionAction(target.dataset.messageId, target.dataset.answer);
  }

  /** @this {ArcHud} */
  static #onQuestionStep(event, target) {
    const id = target.dataset.id;
    const draft = this.#qdrafts.get(id);
    const current = Array.isArray(draft) ? draft[0]?.value : draft;
    this.#setQuestionValue(id, (Number(current) || 0) + (Number(target.dataset.step) || 0));
    this.render({ parts: ["main"] });
  }

  /** A question's false value in the Questions list, as #setLieValue. */
  #setQuestionValue(id, value) {
    const draft = this.#qdrafts.get(id);
    if (Array.isArray(draft)) { if (draft[0]) draft[0].value = Math.max(1, value); }
    else this.#qdrafts.set(id, Math.max(questionOf(game.messages.get(id))?.fact === "hp" ? 1 : -99, value));
  }

  /** @this {ArcHud} */
  static async #onQuestionSend(event, target) {
    const id = target.dataset.id;
    await answerQuestion(id, { lie: this.#qdrafts.get(id) });
    this.#qdrafts.delete(id);
    this.render({ parts: ["main", "rail"] });
  }

  /** @this {ArcHud} */
  static async #onQuestionNone(event, target) {
    await answerQuestion(target.dataset.id, { none: true });
    this.#qdrafts.delete(target.dataset.id);
    this.render({ parts: ["main", "rail"] });
  }

  async #settleLie(write) {
    const actor = this.#intelActor();
    if (!actor || !game.user.isGM || this.state.composer?.lie?.actor !== actor.id) return;
    await write(actor);
    this.state.composer.lie = null;
    this.render({ parts: ["main", "target"] });
  }

  /** @this {ArcHud} */
  static #onTargetMember(event, target) {
    const token = game.actors.get(target.dataset.memberId)?.getActiveTokens?.()[0];
    token?.setTarget?.(!token.isTargeted, { releaseOthers: true });
  }

  /** @this {ArcHud} */
  static #onOpenSheet(event, target) {
    game.actors.get(target.dataset.memberId)?.sheet?.render(true);
  }

  /** @this {ArcHud} */
  static async #onRollSave(event, target) {
    const request = this.state.requestedSave;
    const ability = String(target.dataset.save ?? "");
    if (!this.actor?.system?.abilities?.[ability]) return;
    const dc = Number(request?.key === ability ? request.dc : 0);
    const { config, message } = rollKeys(event);
    await this.actor.rollSavingThrow?.({ ability, ...config, ...(Number.isFinite(dc) && dc > 0 ? { target: dc } : {}) }, { configure: false }, message);
    this.state.requestedSave = null;
    this.render({ parts: ["main"] });
  }

  requestSave(request = {}) {
    if (request.actorUuid && ![this.actor?.uuid, this.actor?.id].includes(request.actorUuid)) return false;
    const label = request.label ?? game.i18n.format("ARCHUD.ActionHud.SaveSave", { save: abilityLabel(request.key) });
    this.state.requestedSave = { key: request.key, dc: request.dc ?? null, label: request.dc ? `${label}, DC ${Number(request.dc)}` : label };
    this.render({ parts: ["main"] });
    return true;
  }

  useHotkey(digit) {
    if (this.collapsed || this.state.mid !== "cards") return false;
    const index = digit === 0 ? 9 : digit - 1;
    const card = this.element?.querySelectorAll("[data-hud-cards] [data-action='useCard']")?.[index];
    if (!card || index >= HOTKEY_CARDS) return false;
    card.click();
    return true;
  }
}

let hud = null;
const refresh = createHudRefreshScheduler(parts => hud?.refresh(parts));
const SOCKET = `module.${MODULE_ID}`;

/** GM helper: show a save (with its DC) in the turn row of the owning players' HUDs. */
function requestSave(request = {}) {
  game.socket?.emit(SOCKET, { type: "requestSave", request });
  return hud?.requestSave(request) ?? false;
}

/**
 * Keybindings must be registered during init. Names, descriptions and starting keys come from keys.mjs: Turn ArcHUD on
 * or off, Close the composer, Hotkey 1 to Hotkey 10.
 */
export function registerHudKeybindings() {
  const onDown = hotkey => {
    if (hotkey.action === "toggleHud") return () => { setOn(!isOn()); return true; };
    if (hotkey.action === "actionHudBack") return () => {
      if (hud?.rendered && hud.state.incomingOpen) { void hud.closeIncoming(); return true; }
      if (!hud?.rendered || hud.state.mid !== "composer") return false;
      hud.closeComposer();
      return true;
    };
    return () => Boolean(hud?.rendered && hud.useHotkey(hotkey.digit));
  };
  for (const hotkey of HOTKEYS) {
    game.keybindings.register(MODULE_ID, hotkey.action, {
      name: hotkey.name, hint: hotkey.hint, editable: hotkey.keys.map(binding => ({ ...binding, modifiers: [...binding.modifiers] })),
      onDown: onDown(hotkey), restricted: false,
      ...(hotkey.action === "toggleHud" ? {} : { precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY })
    });
  }
}

export function registerActionHud() {
  hud ??= new ArcHud();
  game.arcHud = { ...(game.arcHud ?? {}), hud, refresh, toggle: () => setOn(!isOn()), executeAction: executeHudAction, requestSave, controlledCombatActor, getCombatEconomy, resetIntel };
  Hooks.once("ready", () => {
    game.socket?.on(SOCKET, data => { if (data?.type === "requestSave") hud.requestSave(data.request ?? {}); });
    if (game.combat) hud.showForCombat();
  });
  Hooks.once("setup", () => patchMovementHistory());
  Hooks.on("createCombat", () => hud.showForCombat());
  Hooks.on("deleteCombat", combat => {
    if (game.users.activeGM?.isSelf && isLeadWindow()) void clearCompanionMovement(combat, { ended: true });
    selectedTokenId = "";
    if (game.combat) hud.showForCombat();
    // a new encounter can start while the HUD is still leaving the last one
    else void hud.close().then(() => { if (game.combat && !hud.rendered) return hud.showForCombat(); });
  });
  Hooks.on("updateCombat", async (combat, changes) => {
    const combatant = combat.combatant;
    const turnChanged = ["turn", "round"].some(key => Object.hasOwn(changes ?? {}, key));
    if (combatant && turnChanged) {
      const economy = getCombatEconomy(combatant.actor, combat);
      const responsible = (game.users.activeGM ? game.users.activeGM.id === game.user.id : combatant.actor?.isOwner) && isLeadWindow();
      if (economy && economy.key !== economyCycleKey(combat) && responsible) await resetCombatEconomy(combatant, combat);
      if (responsible) {
        await clearCompanionMovement(combat);
        await startCompanionTurns(combatant, combat);
      }
    }
    if (!hud.rendered && game.combat) return hud.showForCombat();
    refresh();
  });
  // (whose companion a creature is depends on who is in the encounter)
  for (const hook of ["createCombatant", "deleteCombatant"]) Hooks.on(hook, () => { clearProfiles(); refresh(); });
  Hooks.on("updateCombatant", () => refresh());
  Hooks.on("targetToken", (user, token, targeted) => {
    if (user?.id !== game.user?.id) return;
    hud.state.targetTokens = localTargetTokens(user, token, targeted);
    // The rail's Study and Intel buttons depend on the target too.
    refresh(["target", "main", "rail"]);
  });
  Hooks.on("canvasReady", () => {
    hud.state.targetTokens = localTargetTokens(game.user);
    refresh();
  });
  Hooks.on("controlToken", (token, controlled) => {
    if (controlled && token?.actor) selectedTokenId = token.id;
    // A GM's click on a creature opens its Intel straight away, without targeting it. Not on that creature's own turn,
    // when the GM is running it and wants its actions.
    if (controlled && hud && intelOnClick(token)) hud.pendingIntel = token.id;
    refresh();
  });
  Hooks.on("updateActor", (actor, changes) => {
    const flags = changes?.flags?.[MODULE_ID];
    if (game.user?.isGM && flags && ("incoming" in flags || "-=incoming" in flags)) refresh(["rail", "main"]);
    const parts = hudRefreshPartsForActor({
      actorId: actor.id, hudActorId: hud?.actor?.id,
      targetActorIds: (hud?.state?.targetTokens ?? []).map(token => token.actor?.id).filter(Boolean),
      partyActorIds: partyMembers(game.actors?.party).map(entry => entry.id)
    });
    if (parts.length) refresh(parts);
  });
  // What the creature's items say about its turn (Extra Attack, Multiattack) is read again when they change.
  for (const hook of ["createItem", "updateItem", "deleteItem"]) Hooks.on(hook, () => { clearProfiles(); refresh(HUD_PARTS); });
  for (const hook of ["createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) Hooks.on(hook, () => { clearProfiles(); refresh(HUD_PARTS); });
  Hooks.on("updateToken", () => refresh(["hero", "target", "main", "rail"]));
  // A placed area (a v14 Template Region) that moves, changes or goes away changes who's in it.
  for (const hook of ["createRegion", "updateRegion", "deleteRegion"]) Hooks.on(hook, () => { if (hud?.state?.composer?.area) refresh(["main", "target"]); });
  Hooks.on("moveToken", async (token, movement, operation, user) => {
    if (setting("trackMovement", true) && !operation?.isUndo && isLeadWindow()) await recordHudMovement(token, movement, user);
    refresh(["rail", "main"]);
  });
  Hooks.on("createChatMessage", async message => {
    if (!hud?.rendered) return;
    hud.noteChatMessage(message);
    void hud.flyOutcome(message);
    // A save against the area spell in the composer fills in its target card.
    refresh(hud.state.composer?.area?.cast ? ["target", "rail", "main"] : ["target", "rail"]);
  });
  for (const hook of ["updateChatMessage", "deleteChatMessage"]) Hooks.on(hook, () => { if (hud?.rendered) refresh(["target"]); });
  Hooks.on("clientSettingChanged", key => { if (key === "core.messageMode" && hud?.rendered) refresh(["rail"]); });
  Hooks.on("updateSetting", document => {
    if (!String(document?.key ?? "").startsWith(`${MODULE_ID}.`)) return;
    clearProfiles();
    refresh(["target", "main"]);
  });
  Hooks.on("updateUser", (user, changes) => {
    const hotbarChanged = foundry.utils.hasProperty(changes, "hotbar") || Object.keys(changes ?? {}).some(key => key.startsWith("hotbar"));
    if (user.id === game.user.id && hotbarChanged) refresh(["main", "rail"]);
  });
  window.addEventListener("resize", () => hud?.syncBounds());
  watchSidebar(() => hud?.syncBounds());
  return hud;
}
