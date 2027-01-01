import { DEFAULT_HEALTH_BANDS, DEFAULT_RECALL_ORDER, HP_DISPLAY_LABELS, MODULE_ID, MOVEMENT_OVER, MOVEMENT_OVER_LABELS, RECALL_FALSE_LABELS, REVEAL_MODES, REVEAL_MODE_LABELS } from "./hud/constants.mjs";

export function registerSettings() {
  const register = (key, data) => game.settings.register(MODULE_ID, key, data);
  const refreshHud = () => game.arcHud?.refresh?.();

  // For this player only; the scene-control button, the settings window's switch and the keybinding change it too.
  register("enabled", {
    name: "Use ArcHUD",
    hint: "Turn it off to play without ArcHUD on your own screen. Foundry's hotbar and player list come back, and the other players keep theirs.",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: value => game.arcHud?.applyPower?.(value)
  });
  register("revealMode", {
    name: "Information reveal method",
    hint: "What players see about creatures they target. Always hidden: name, portrait, conditions and a health band only. Always shown: everything. Study: successful Study checks reveal facts. GM toggle: you reveal facts by hand from the HUD. Mechanic auto reveal: AC after an attack, a save once the creature rolls it, and vulnerabilities, resistances or immunities once damage meets them. In the last three modes you can also reveal facts by hand. Allies and party members are always fully visible.",
    scope: "world", config: true, restricted: true, type: String,
    choices: { ...REVEAL_MODE_LABELS },
    default: REVEAL_MODES.RECALL,
    onChange: refreshHud
  });
  register("recallOrder", {
    name: "Study reveal order",
    hint: "The order facts are revealed by successful Study checks. Use: level, hp, ac, str, dex, con, int, wis, cha, vulnerabilities, resistances, immunities, conditions. Facts you leave out are revealed last.",
    scope: "world", config: true, restricted: true, type: String,
    default: DEFAULT_RECALL_ORDER,
    onChange: refreshHud
  });
  register("recallCriticalFacts", {
    name: "Facts for beating the DC by 10",
    hint: "A success reveals one fact. Beating the DC by 10 or more reveals this many.",
    scope: "world", config: true, restricted: true, type: Number,
    range: { min: 1, max: 5, step: 1 },
    default: 2
  });
  register("announceReveals", {
    name: "Whisper Study reveals",
    hint: "Whisper the player (and GM) which facts a Study check just revealed.",
    scope: "world", config: true, restricted: true, type: Boolean, default: true
  });
  register("announceMechanicReveals", {
    name: "Whisper mechanic reveals",
    hint: "Whisper the GM each time the mechanic mode reveals a fact.",
    scope: "world", config: true, restricted: true, type: Boolean, default: false
  });
  const hpChoices = { ...HP_DISPLAY_LABELS };
  register("hpEstimate", {
    name: "Display target HP estimates",
    hint: "The health band's name (Unharmed, Bloodied, Near Death…) on a creature whose Hit Points the party doesn't know. Contextual: once the party has learned something about it.",
    scope: "world", config: true, restricted: true, type: String, choices: hpChoices, default: "on", onChange: refreshHud
  });
  register("hpBar", {
    name: "Display target HP bar",
    hint: "The HP bar on a creature. Until the party knows its Hit Points the bar is split into the health bands. Contextual: once the party has learned something about it.",
    scope: "world", config: true, restricted: true, type: String, choices: hpChoices, default: "on", onChange: refreshHud
  });
  register("recallFalse", {
    name: "False information on a bad failure",
    hint: "Missing a Study check's DC by 10 or more. Off: it goes to the GM in chat and in Questions, to make up a value, write one or tell nothing. Auto: it reveals the next fact with a made-up value, whispered as a success would be. The GM sees which facts are false.",
    scope: "world", config: true, restricted: true, type: String, choices: { ...RECALL_FALSE_LABELS }, default: "off", onChange: refreshHud
  });
  // The GM's changes to what actions cost and include (custom-actions.mjs), set from a composer's pen or the settings
  // window's Actions page.
  register("actionChanges", { scope: "world", config: false, restricted: true, type: Object, default: {}, onChange: refreshHud });
  register("recallAsk", {
    name: "Players choose what they learn",
    hint: "After a Study check the player picks the fact they want to know, whatever the result. A bad failure on it goes to the GM to answer with false information, unless False information on a bad failure is Auto.",
    scope: "world", config: true, restricted: true, type: Boolean, default: false, onChange: refreshHud
  });
  register("trackMovement", {
    name: "Track movement",
    hint: "Moving your token on your turn uses up its Speed, in feet, and standing up uses half of it.",
    scope: "world", config: true, restricted: true, type: Boolean, default: true,
    onChange: refreshHud
  });
  register("movementOver", {
    name: "Moving past your Speed",
    hint: "Take the Dash: moving further than your Speed uses your action for the Dash (a bonus action with Cunning Action and the like). Only show it: the HUD shows how far past it you are.",
    scope: "world", config: true, restricted: true, type: String, choices: { ...MOVEMENT_OVER_LABELS }, default: MOVEMENT_OVER.DASH, onChange: refreshHud
  });
  register("standardActions", {
    name: "List the standard actions",
    hint: "Dash, Disengage, Dodge, Help, Hide, Search, Study, Grapple, Shove and the rest on the HUD's Basic tab.",
    scope: "world", config: true, restricted: true, type: Boolean, default: true, onChange: refreshHud
  });
  register("autoRollStrikeDamage", {
    name: "Auto roll damage on a hit",
    hint: "A hit rolls its damage and a critical hit its critical damage straight away, and the result card shows it. Off: press Damage yourself.",
    scope: "client", config: true, type: Boolean, default: true
  });
  register("autoRollAbilityDamage", {
    name: "Auto roll save damage and healing",
    hint: "A spell or feature that deals damage on a save, or heals, rolls it as soon as it's used from the HUD. Off: press Damage yourself.",
    scope: "client", config: true, type: Boolean, default: false
  });
  register("gmIntelOnClick", {
    name: "Auto open Intel when clicking an NPC actor",
    hint: "Select an enemy's token to see and reveal what the party knows about it, without targeting it. Not on that creature's own turn.",
    // Off unless a GM wants it.
    scope: "client", config: true, restricted: false, type: Boolean, default: false,
    onChange: refreshHud
  });
  register("recallSuggest", {
    name: "Suggest the Study skill",
    hint: "Study stars the skill that covers the creature's kind (Arcana for a construct, Religion for an undead) and picks it first, for everyone. Off, the best skill is picked and nothing hints at what the creature is.",
    scope: "world", config: true, restricted: true, type: Boolean, default: false,
    onChange: refreshHud
  });
  register("countOutsideRolls", {
    name: "Count rolls made outside the HUD",
    hint: "An attack, a spell or a feature used from the character sheet or a chat card uses up your turn, as it would from the HUD.",
    scope: "world", config: true, restricted: true, type: Boolean, default: true,
    onChange: refreshHud
  });
  register("enforceEconomy", {
    name: "Enforce action limits",
    hint: "Block HUD actions when it isn't your turn or the action, bonus action or reaction they take is used. Turn off for tables that track turns loosely.",
    scope: "world", config: true, restricted: true, type: Boolean, default: true,
    onChange: refreshHud
  });
  register("autoShow", {
    name: "Open the HUD automatically in combat",
    hint: "When off, open it with the keybinding or game.arcHud.toggle().",
    scope: "client", config: true, type: Boolean, default: true
  });
  register("autoApplyDamage", {
    name: "Apply damage automatically",
    hint: "A hit's damage goes on the creature it hit as soon as it's rolled, instead of waiting on that creature's portrait for its owner to take it. Shield, Uncanny Dodge and other reactions are left to the table.",
    scope: "world", config: true, restricted: true, type: Boolean, default: false
  });
  register("promptSaves", {
    name: "Ask players for saves",
    hint: "A player whose creature has to save gets a button to roll it, then sees the result.",
    scope: "world", config: true, restricted: true, type: Boolean, default: false
  });
  register("autoDying", {
    name: "Death saves from damage at 0 HP",
    hint: "For characters. Damage at 0 Hit Points is a failed death save (two from a critical hit), and damage that leaves the Hit Point maximum or more over kills outright. Turn it off if another module already does this.",
    scope: "world", config: true, restricted: true, type: Boolean, default: true
  });
  register("exploreBar", {
    name: "Out of combat: show the exploration bar",
    hint: "While no combat is running, a bar at the bottom left with your character's portrait, HP, Sheet and Party, and menus of ability checks, saves, skills, tools and rests. The player list sits above it.",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: () => game.arcHud?.syncExplore?.()
  });

  // The player list above the HUD and the exploration bar (player-list.mjs).
  register("performanceStats", {
    name: "Display performance information",
    hint: "Each online user's ping and your framerate, in the player list above the HUD and the exploration bar.",
    scope: "client", config: true, type: String,
    choices: { both: "On", fps: "FPS only", ping: "Ping only", off: "Off" },
    default: "both",
    onChange: () => game.arcHud?.syncPlayerList?.()
  });
  register("playerList", {
    name: "Display other users",
    hint: "Who the player list above the HUD and the exploration bar shows: no one, the users online, or everyone. Its arrow shows everyone either way.",
    scope: "client", config: true, type: String,
    choices: { off: "Off", active: "Active only", all: "All" },
    default: "active",
    onChange: () => game.arcHud?.syncPlayerList?.()
  });
  register("playerListHidden", { scope: "client", config: false, type: Boolean, default: false, onChange: () => game.arcHud?.syncPlayerList?.() });

  register("intel", { scope: "world", config: false, type: Object, default: {}, onChange: refreshHud });
  register("healthBands", { scope: "world", config: false, type: Array, default: DEFAULT_HEALTH_BANDS.map(entry => ({ ...entry })) });

  // Themes: the theme in use and your own themes. Picked in ArcHUD's settings window (right-click the swords › Theme).
  const reTheme = () => { refreshHud(); game.arcHud?.explore?.render?.(); };
  register("theme", { scope: "client", config: false, type: String, default: "", onChange: reTheme });
  register("customThemes", { scope: "client", config: false, type: Array, default: [], onChange: reTheme });
  register("playerAllLayout", {
    name: "All tab layout",
    hint: "How a character's All tab lists everything it can do. Rows: one row each with its roll, damage and range; the picked row opens on its text. Badges: rows for the character's own attacks and features, the actions anyone can take as badges. Cards: the cards of the other tabs in one scroll. Two column: a compact list, with what the picked one does beside it.",
    scope: "client", config: true, type: String,
    choices: { rows: "Rows", chips: "Badges", cards: "Cards", detail: "Two column" },
    default: "rows",
    onChange: refreshHud
  });
  // The Display page: the composer's minimum and maximum height, each "326" (px) or "40%" (of the window).
  register("panelHeight", {
    name: "Composer maximum height",
    hint: "The tallest the composer gets (the All tab and a creature's panel), in px or % of the window. Its top edge drags too.",
    scope: "client", config: false, type: String, default: "326",
    onChange: () => game.arcHud?.hud?.syncBounds?.()
  });
  register("panelMin", {
    name: "Composer minimum height",
    hint: "The shortest the composer gets, even with little in it, in px or % of the window.",
    scope: "client", config: false, type: String, default: "326",
    onChange: () => game.arcHud?.hud?.syncBounds?.()
  });
  // Outcomes on portraits, one switch for each portrait.
  register("flyTextHero", {
    name: "Display outcome on hero portrait",
    hint: "Float HIT, MISS, CRITICAL HIT!!! and the like over your portrait: your own checks and saves, and attacks against you.",
    scope: "client", config: true, type: Boolean, default: true
  });
  register("flyTextTarget", {
    name: "Display outcome on target portrait",
    hint: "Float HIT, MISS, CRITICAL HIT!!! and the like over your target's portrait when you roll against it.",
    scope: "client", config: true, type: Boolean, default: true
  });
  register("actionHudMinimized", { scope: "client", config: false, type: Boolean, default: false, onChange: refreshHud });
  register("actionHudChat", { scope: "client", config: false, type: Object, default: {} });
  // "auto" (fit the screen) or a size typed or picked on the Display page (50% to 200%; stored as a fraction, 1.1 = 110%)
  register("actionHudScale", {
    name: "HUD size",
    hint: "The HUD is laid out for 1920×1080 and grows to fit bigger screens. Set a fixed size instead on ArcHUD's Display page.",
    scope: "client", config: false, type: String,
    default: "auto",
    onChange: () => game.arcHud?.hud?.syncBounds?.()
  });
}
