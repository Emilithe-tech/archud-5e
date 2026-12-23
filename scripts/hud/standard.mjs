/**
 * The actions anyone can take: Dash, Disengage, Dodge, Help, Hide… dnd5e has rules pages for them but nothing to use, so
 * the HUD has its own, for whichever rules version the world is on. Their names, pictures and text are the system's.
 */
import { config, creatureType, hasCondition, rulesVersion } from "./dnd5e.mjs";

const ICON = name => `systems/dnd5e/icons/svg/action/${name}.svg`;
const A = Object.freeze({ type: "action", actions: 1 });
const FREE = Object.freeze({ type: "free", actions: 0 });

const TABLE = Object.freeze([
  { slug: "dash", img: ICON("dash"), icon: "fa-solid fa-person-running", rule: "dash", effects: { dash: true } },
  { slug: "disengage", img: ICON("disengage"), icon: "fa-solid fa-person-walking-arrow-right", rule: "disengage", effects: { disengage: true } },
  { slug: "dodge", img: ICON("dodge"), icon: "fa-solid fa-person-falling-burst", rule: "dodge", effects: { dodge: true } },
  { slug: "help", img: ICON("help"), icon: "fa-solid fa-handshake-angle", rule: "help" },
  { slug: "hide", img: ICON("hide"), icon: "fa-solid fa-user-secret", rule: "hide", skills: ["ste"], dc: { modern: 15 } },
  { slug: "influence", img: ICON("influence"), icon: "fa-solid fa-comments", rule: "influence", only: "modern", skills: ["dec", "itm", "prf", "per", "ani"], dc: { modern: 15 } },
  { slug: "search", img: ICON("search"), icon: "fa-solid fa-magnifying-glass", rule: "search", skills: { modern: ["prc", "ins", "med", "sur"], legacy: ["prc", "inv"] } },
  { slug: "study", img: ICON("study"), icon: "fa-solid fa-brain", rule: "study", skills: ["arc", "his", "inv", "nat", "rel"] },
  { slug: "utilize", img: ICON("utilize"), icon: "fa-solid fa-hand-pointer", rule: { modern: "utilize", legacy: "useanobject" } },
  { slug: "grapple", img: ICON("pull"), icon: "fa-solid fa-hand-back-fist", rule: { modern: "grappling", legacy: "grapple" }, attack: true, save: { abilities: ["str", "dex"] }, contest: { roll: "ath", against: ["ath", "acr"] }, applies: "grappled" },
  { slug: "shove", img: ICON("push"), icon: "fa-solid fa-hand", rule: { modern: "unarmedstrike", legacy: "shove" }, attack: true, save: { abilities: ["str", "dex"] }, contest: { roll: "ath", against: ["ath", "acr"] }, choices: ["prone", "push"], applies: "prone" },
  { slug: "escape", img: ICON("swap"), icon: "fa-solid fa-unlock", rule: "escapingagrapple", skills: ["ath", "acr"], when: actor => hasCondition(actor, "grappled") },
  { slug: "stand", img: "systems/dnd5e/icons/svg/movement/walk.svg", icon: "fa-solid fa-person", rule: "standingup", cost: FREE, stands: true, when: actor => hasCondition(actor, "prone") }
]);

const forRules = (value, rules) => (value && typeof value === "object" && !Array.isArray(value) ? value[rules] ?? null : value ?? null);

/** The standard actions of this world's rules version, with what each rolls. */
export function standardActions(rules = rulesVersion()) {
  return TABLE.filter(entry => !entry.only || entry.only === rules).map(entry => ({
    ...entry, cost: entry.cost ?? A, skills: forRules(entry.skills, rules) ?? [], dc: forRules(entry.dc, rules),
    ruleKey: forRules(entry.rule, rules) ?? "",
    save: rules === "modern" ? entry.save ?? null : null, contest: rules === "legacy" ? entry.contest ?? null : null
  }));
}
export const standardAction = (slug, rules = rulesVersion()) => standardActions(rules).find(entry => entry.slug === slug) ?? null;

/** The system's rules page for a standard action, as a uuid to read or open. */
export function rulePage(key) {
  const entry = config().rules?.[String(key ?? "").toLowerCase()];
  return String(typeof entry === "string" ? entry : entry?.reference ?? "");
}

/** Which skill the Study action uses for a kind of creature (2024 rules, Areas of Knowledge). */
const STUDY = Object.freeze({ aberration: "arc", construct: "arc", elemental: "arc", fey: "arc", monstrosity: "arc", giant: "his", humanoid: "his", beast: "nat", dragon: "nat", ooze: "nat", plant: "nat", celestial: "rel", fiend: "rel", undead: "rel" });
export const studySkill = actor => STUDY[creatureType(actor)] ?? "";
