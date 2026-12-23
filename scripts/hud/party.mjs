/**
 * The party in the middle and the turn order on the tab over the stats. The Party button in the turn bar opens a composer
 * with one card per party member, in turn order; the tab over the stats shows this creature's initiative, its place in
 * the order and the attacks its action still holds.
 */
import { number } from "./constants.mjs";
import { combatantForActor, isActiveCombatant } from "./economy.mjs";
import { activeConditions, actorLevel, armorClass, crText, hitPoints, inspiration, partyFor, partyMembers, passivePerception, visibleName } from "./dnd5e.mjs";
import { dyingState } from "./dying.mjs";

const L = key => globalThis.game?.i18n?.localize?.(key) ?? key;
const F = (key, data) => globalThis.game?.i18n?.format?.(key, data) ?? key;
const T = key => `ARCHUD.ActionHud.TurnTab.${key}`;

/** Class and level of a character ("Fighter 5 / Rogue 2"), or a creature's Challenge Rating. */
export function classLine(actor) {
  if (actor?.type !== "character") {
    const cr = actorLevel(actor);
    return cr === null ? "" : F("ARCHUD.ActionHud.DnD.CR", { cr: crText(cr) });
  }
  const classes = [...(actor.items ?? [])].filter(item => item?.type === "class");
  return classes.length ? classes.map(item => `${item.name} ${number(item.system?.levels)}`).join(" / ") : F("ARCHUD.ActionHud.Hero.Level", { level: actorLevel(actor) });
}

/** The attacks already paid for this turn: the Attack action's, a Multiattack's, Flurry of Blows'. */
export function attacksLeft(economy) {
  const credits = (economy?.credits ?? []).filter(credit => !credit.last && (credit.kinds ?? ["attack"]).includes("attack") && credit.max > 0);
  if (!credits.length) return null;
  const left = credits.reduce((sum, credit) => sum + number(credit.left), 0), max = credits.reduce((sum, credit) => sum + number(credit.max), 0);
  return left > 0 ? { left, max, name: credits.map(credit => credit.name).join(" · ") } : null;
}

/** A condition's text as one plain line: links read as their labels, the tags dropped, the first sentence kept. */
export function conditionLine(html) {
  const text = String(html ?? "")
    .replace(/@\w+\[[^\]]*\](?:\{([^}]*)\})?/g, (_, label) => label ?? "")
    .replace(/\[\[[^\]]*\]\](?:\{([^}]*)\})?/g, (_, label) => label ?? "")
    .replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  const sentence = text.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? text;
  return sentence.length > 160 ? `${sentence.slice(0, 159).trimEnd()}…` : sentence;
}

/** A member's conditions as dnd5e's icons, each with its value and what it does in the tooltip. */
export function memberConditions(member) {
  return activeConditions(member).map(condition => {
    const label = condition.value ? `${condition.name} ${condition.value}` : condition.name;
    return { id: condition.id, img: condition.img, label, value: condition.value > 0 ? condition.value : "", tip: label };
  });
}

/** 1st, 2nd, 3rd, 4th … 11th, 12th, 13th, 21st. */
export function ordinal(n) {
  const value = Math.trunc(number(n));
  const tens = value % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : { 1: "st", 2: "nd", 3: "rd" }[value % 10] ?? "th";
  return `${value}${suffix}`;
}

/** The turns this user can see, in order (a player doesn't count hidden creatures). */
function visibleTurns(combat, user = globalThis.game?.user) {
  return [...(combat?.turns ?? [])].filter(turn => user?.isGM || !turn.hidden);
}

/**
 * Where this creature is in the round: its initiative, its place (2nd of 5), whether it's acting now, how many turns
 * until it acts, and the attacks it has left. Null outside combat.
 */
export function turnOrder(actor, economy, combat = globalThis.game?.combat, user = globalThis.game?.user) {
  const combatant = combatantForActor(actor, combat);
  if (!combat || !combatant) return null;
  const turns = visibleTurns(combat, user);
  const place = turns.findIndex(turn => turn.id === combatant.id);
  const current = turns.findIndex(turn => turn.id === combat.combatant?.id);
  const yours = Boolean(combat.started && isActiveCombatant(combatant, combat));
  const total = turns.length;
  const until = place >= 0 && current >= 0 ? (place - current + total) % total : null;
  const rolled = Number.isFinite(combatant.initiative);
  const attacks = yours ? attacksLeft(economy) : null;
  const map = attacks ? `${attacks.left}/${attacks.max}` : "";
  const order = turns.map((turn, at) => ({ name: visibleName(turn.token, turn.name), initiative: Number.isFinite(turn.initiative) ? turn.initiative : null, you: at === place, current: at === current, done: current >= 0 && at < current }));
  const tip = [
    rolled ? F(T("TipInit"), { value: combatant.initiative, place: ordinal(place + 1), total }) : L(T("TipNoInit")),
    yours ? (combatant.isSeat ? F("ARCHUD.ActionHud.Companion.Turn", { name: combatant.master?.actor?.name ?? "" }) : L(T("TipYours"))) : until ? F(T("TipUntil"), { count: until }) : "",
    attacks ? F(T("TipAttacks"), { name: attacks.name, left: attacks.left, max: attacks.max }) : "",
    order.map((entry, at) => `${at + 1}. ${entry.name}${entry.initiative === null ? "" : ` ${entry.initiative}`}${entry.you ? ` (${L(T("You"))})` : ""}`).join(" · ")
  ].filter(Boolean).join(". ");
  return {
    initiative: rolled ? String(combatant.initiative) : "—", rolled, place: place >= 0 ? ordinal(place + 1) : "", total, yours, until,
    map, mapOff: !map, order, tip,
    // a companion's turn is its master's
    whose: combatant.isSeat ? F("ARCHUD.ActionHud.Companion.Turn", { name: combatant.master?.actor?.name ?? "" }) : ""
  };
}

/**
 * One card per party member (this creature too), in turn order during combat: portrait, name, class and level, HP,
 * AC, Heroic Inspiration, initiative and place; Target, Sheet and Pin.
 */
export function partyCards(actor, { pins = [], combat = globalThis.game?.combat, user = globalThis.game?.user } = {}) {
  const party = partyFor(actor);
  const members = partyMembers(party);
  const list = members.some(member => member.id === actor?.id) || !actor ? members : [actor, ...members];
  const turns = visibleTurns(combat, user);
  const placeOf = member => {
    const combatant = combatantForActor(member, combat);
    const at = combatant ? turns.findIndex(turn => turn.id === combatant.id) : -1;
    return { at, initiative: combatant && Number.isFinite(combatant.initiative) ? combatant.initiative : null, current: Boolean(combatant && combat?.combatant?.id === combatant.id) };
  };
  return list.map(member => {
    const hp = hitPoints(member);
    const dying = dyingState(member);
    const hero = inspiration(member);
    const place = placeOf(member);
    const token = member.getActiveTokens?.()[0] ?? null;
    return {
      id: member.id, name: member.name, img: member.img, you: member.id === actor?.id,
      sub: classLine(member),
      hp: { value: hp.value, max: hp.max, percent: hp.max ? Math.round(Math.max(0, Math.min(1, hp.value / hp.max)) * 100) : 0 },
      down: hp.value <= 0, dying: dying?.failures ?? 0,
      ac: armorClass(member) ?? "—", perception: passivePerception(member) ?? "—",
      hero: hero ? Array.from({ length: hero.max }, (_, index) => ({ on: index < hero.value })) : [],
      heroTip: hero ? L(hero.value > 0 ? "ARCHUD.ActionHud.DnD.Inspired" : "ARCHUD.ActionHud.DnD.NotInspired") : "",
      place: place.at >= 0 ? ordinal(place.at + 1) : "", initiative: place.initiative === null ? "" : String(place.initiative), acting: place.current,
      order: place.at >= 0 ? place.at : 999,
      conditions: memberConditions(member),
      pinned: pins.includes(member.id), canTarget: Boolean(token) && member.id !== actor?.id, canOpen: Boolean(member.isOwner || user?.isGM)
    };
  }).sort((a, b) => a.order - b.order);
}
