import { MODULE_ID } from "./hud/constants.mjs";
import { PARTIALS, PART_TEMPLATES, registerActionHud, registerHudKeybindings } from "./hud/controller.mjs";
import { registerHudActionProvider } from "./hud/discovery.mjs";
import { TEMPLATE as EXPLORE_TEMPLATE, registerExploreBar } from "./hud/explore.mjs";
import { registerIntelHooks } from "./hud/intel-hooks.mjs";
import { registerRecallAsk } from "./hud/recall-ask.mjs";
import { registerDyingAutomation } from "./hud/dying.mjs";
import { applyPower, registerPower } from "./hud/power.mjs";
import { WINDOW_PARTIALS, WINDOW_TEMPLATE, closeConfig, openConfig, refreshConfig, registerConfigMenu } from "./hud/config.mjs";
import { ORDER_TEMPLATE } from "./hud/order-window.mjs";
import { runSteps } from "./hud/macro.mjs";
import { registerSheetSync } from "./hud/sheet-sync.mjs";
import { registerWindows } from "./hud/windows.mjs";
import { registerDamageRelay } from "./hud/damage-relay.mjs";
import { registerIncoming } from "./hud/incoming.mjs";
import { registerSavePrompt } from "./hud/save-prompt.mjs";
import { registerDeletedActions } from "./hud/undo.mjs";
import { pruneHudPreferences } from "./hud/preferences.mjs";
import { queuePlayerList, registerPlayerList } from "./hud/player-list.mjs";
import { registerSettings } from "./settings.mjs";

/**
 * Foundry reads module.json only when a world launches, so a stylesheet added or renamed in the manifest isn't loaded
 * after a plain reload. Add it ourselves when it's missing, so an update only ever needs F5.
 */
function ensureStylesheet() {
  const path = `modules/${MODULE_ID}/styles/action-hud.css`;
  const loaded = [...document.querySelectorAll("link[rel='stylesheet']")].some(link => link.getAttribute("href")?.includes(path));
  if (loaded) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = foundry.utils.getRoute(path);
  document.head.append(link);
}

Hooks.once("init", async () => {
  if (game.system?.id !== "dnd5e") {
    console.warn(`${MODULE_ID} | This module needs the D&D Fifth Edition system; it stays inactive in ${game.system?.id}.`);
    return;
  }
  ensureStylesheet();
  registerSettings();
  registerHudKeybindings();
  game.arcHud = { registerHudActionProvider };
  registerActionHud();
  // Out of combat: the exploration bar
  registerExploreBar();
  registerIntelHooks();
  registerRecallAsk();
  registerSheetSync();
  // Deleting an action's chat card gives the action back.
  registerDeletedActions();
  // Damage at 0 Hit Points counts on the death saves.
  registerDyingAutomation();
  // A hit's damage waits on the creature it hit until it's applied.
  registerIncoming();
  // A save a player's creature has to make is asked of that player.
  registerSavePrompt();
  // The player list above the HUD and the exploration bar.
  registerPlayerList();
  // The one button: on/off, right-click for settings.
  registerPower();
  Object.assign(game.arcHud, { applyPower, openSettings: openConfig, closeSettings: closeConfig, openConfig, refreshConfig, runSteps, syncPlayerList: queuePlayerList });
  // The settings window: a button in Foundry's Configure Settings too.
  registerConfigMenu();
  await foundry.applications.handlebars.loadTemplates([...PART_TEMPLATES, ...PARTIALS, EXPLORE_TEMPLATE, WINDOW_TEMPLATE, ...WINDOW_PARTIALS, ORDER_TEMPLATE]);
});

Hooks.once("ready", () => {
  if (game.system?.id !== "dnd5e") return;
  // The same user in more than one window: one of them runs the one-client automations.
  registerWindows();
  registerDamageRelay();
  pruneHudPreferences().catch(error => console.warn(`${MODULE_ID} | Couldn't tidy the HUD's saved choices`, error));
});
