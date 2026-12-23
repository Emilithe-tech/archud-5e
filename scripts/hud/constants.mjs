export const MODULE_ID = "archud-5e";

/** Library tabs, in display order. "companions" only appears when the actor has one. */
export const HUD_DOMAINS = Object.freeze(["strikes", "actions", "spells", "skills", "items", "companions", "macros"]);

export const HUD_WORKSPACES = Object.freeze({
  NORMAL: "normal",
  LIBRARY: "library",
  WEAPONS: "weapons",
  COMPOSER: "composer",
  COMPANION: "companion",
  SAVES: "saves"
});

export const AVAILABILITY = Object.freeze({
  AVAILABLE: "available",
  UNAVAILABLE: "unavailable"
});

/** GM-selected policy for what players learn about the creatures they target. */
export const REVEAL_MODES = Object.freeze({
  HIDDEN: "hidden",
  SHOWN: "shown",
  RECALL: "recall-knowledge",
  GM: "gm-toggle",
  MECHANIC: "mechanic"
});

/** Target HP estimates (the band's name) and the HP bar: never, once the party has learned something about the creature, or always. */
export const HP_DISPLAY = Object.freeze({ OFF: "off", CONTEXTUAL: "contextual", ON: "on" });
export const HP_DISPLAY_LABELS = Object.freeze({ off: "ARCHUD.Settings.HpDisplay.off", contextual: "ARCHUD.Settings.HpDisplay.contextual", on: "ARCHUD.Settings.HpDisplay.on" });

/** What a bad failure on a Study check does: nothing, or reveal the next fact with a made-up value. */
export const RECALL_FALSE = Object.freeze({ OFF: "off", AUTO: "auto" });
export const RECALL_FALSE_LABELS = Object.freeze({ off: "ARCHUD.Settings.RecallFalse.off", auto: "ARCHUD.Settings.RecallFalse.auto" });
/** Moving further than your Speed on your turn: take the Dash action for it, or only show it. */
export const MOVEMENT_OVER = Object.freeze({ DASH: "dash", SHOW: "show" });
export const MOVEMENT_OVER_LABELS = Object.freeze({ dash: "ARCHUD.Settings.MovementOver.dash", show: "ARCHUD.Settings.MovementOver.show" });

/** Damage types a made-up vulnerability, resistance or immunity can name. */
export const LIE_DAMAGE_TYPES = Object.freeze(["acid", "cold", "fire", "force", "lightning", "necrotic", "poison", "psychic", "radiant", "thunder", "bludgeoning", "piercing", "slashing"]);
/** Conditions a made-up condition immunity can name. */
export const LIE_CONDITIONS = Object.freeze(["blinded", "charmed", "deafened", "exhaustion", "frightened", "grappled", "incapacitated", "invisible", "paralyzed", "petrified", "poisoned", "prone", "restrained", "stunned", "unconscious"]);

export const REVEAL_MODE_LABELS = Object.freeze({
  [REVEAL_MODES.HIDDEN]: "Always hidden",
  [REVEAL_MODES.SHOWN]: "Always shown",
  [REVEAL_MODES.RECALL]: "Study",
  [REVEAL_MODES.GM]: "GM toggle",
  [REVEAL_MODES.MECHANIC]: "Mechanic auto reveal"
});

/** Modes in which a GM may hand out individual facts from the HUD. */
export const GRANTABLE_MODES = Object.freeze([REVEAL_MODES.RECALL, REVEAL_MODES.GM, REVEAL_MODES.MECHANIC]);

export const SAVE_KEYS = Object.freeze(["str", "dex", "con", "int", "wis", "cha"]);
export const IWR_KEYS = Object.freeze(["vulnerabilities", "resistances", "immunities", "conditions"]);

/** Facts about a target that can be revealed to players. */
export const INTEL_FACTS = Object.freeze([
  Object.freeze({ id: "level", label: "Challenge Rating" }),
  Object.freeze({ id: "hp", label: "Hit Points" }),
  Object.freeze({ id: "ac", label: "Armor Class" }),
  ...SAVE_KEYS.map(id => Object.freeze({ id, label: id.toUpperCase() })),
  Object.freeze({ id: "vulnerabilities", label: "Vulnerabilities" }),
  Object.freeze({ id: "resistances", label: "Resistances" }),
  Object.freeze({ id: "immunities", label: "Immunities" }),
  Object.freeze({ id: "conditions", label: "Condition Immunities" })
]);
export const INTEL_FACT_IDS = Object.freeze(INTEL_FACTS.map(fact => fact.id));

export const DEFAULT_RECALL_ORDER = "vulnerabilities, resistances, immunities, ac, conditions, wis, dex, con, str, int, cha, hp, level";

export const DEFAULT_HEALTH_BANDS = Object.freeze([
  Object.freeze({ id: "unharmed", label: "Unharmed", min: 100 }),
  Object.freeze({ id: "barely-hurt", label: "Barely Hurt", min: 75 }),
  Object.freeze({ id: "injured", label: "Injured", min: 51 }),
  Object.freeze({ id: "badly-injured", label: "Bloodied", min: 25 }),
  Object.freeze({ id: "near-death", label: "Near Death", min: 1 }),
  Object.freeze({ id: "down", label: "Down", min: 0 })
]);

/** Conditions that stop a creature taking actions, bonus actions and reactions. */
export const INCAPACITATING = Object.freeze(["incapacitated", "unconscious", "paralyzed", "petrified", "stunned", "dead"]);

export function number(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** A whole number typed in a box ("+5", "-2", "17"); null while it isn't one yet. */
export function typedNumber(text) {
  const match = /^\s*([+-]?)\s*(\d+)\s*$/.exec(String(text ?? ""));
  return match ? Number(`${match[1]}${match[2]}`) : null;
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, number(value, min)));
}

export function setting(key, fallback = null) {
  try {
    return globalThis.game?.settings?.get?.(MODULE_ID, key) ?? fallback;
  } catch {
    return fallback;
  }
}

export function localize(key, fallback = key) {
  const value = globalThis.game?.i18n?.localize?.(key);
  return value && value !== key ? value : fallback;
}
