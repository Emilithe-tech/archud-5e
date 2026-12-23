/**
 * Spells as the HUD casts them: every way a spell can be cast right now (which slot, which level, or a use of the item
 * or feature it comes from), and what is left to cast it with.
 */
import { number } from "./constants.mjs";
import { activitiesOf, concentrates, config, kindOf, list, spellSlots } from "./dnd5e.mjs";
import { stepLimit, stockOf } from "./stock.mjs";

const MAX_LEVEL = 9;
const methodOf = spell => config().spellcasting?.[spell?.system?.method] ?? null;

/** Whether a spell can be cast at all now: an unprepared one isn't on the HUD (a ritual can still be read from the book). */
export function isPrepared(spell) {
  const system = spell?.system ?? {};
  // dnd5e keeps the spell of a feature, a wand or a scroll as unprepared: what it comes from decides
  if (number(system.level) === 0 || spell?.flags?.dnd5e?.cachedFor) return true;
  const prepares = typeof system.canPrepare === "boolean" ? system.canPrepare : Boolean(methodOf(spell)?.prepares);
  return !prepares || number(system.prepared) > 0;
}
export const isRitual = spell => list(spell?.system?.properties).includes("ritual");
export const needsConcentration = (spell, activity = null) => concentrates(activity) || list(spell?.system?.properties).includes("concentration");

/** Whether the spell takes a slot: Spellcasting and Pact Magic do, innate and at-will spells don't. */
export function usesSlot(spell, activity = null) {
  const system = spell?.system ?? {};
  if (number(system.level) === 0) return false;
  // a Forward casts it for what it uses itself, never for a slot
  if (kindOf(activity) === "forward") return false;
  if (activity?.consumption && activity.consumption.spellSlot === false) return false;
  if (spell?.flags?.dnd5e?.cachedFor) return false;
  return typeof system.canScale === "boolean" ? system.canScale : Boolean(methodOf(spell)?.slots ?? ["spell", "pact"].includes(system.method));
}

/** The item or feature a spell is cast from (a wand's Fireball), and its cast activity. */
export function spellSource(actor, spell) {
  const ref = String(spell?.flags?.dnd5e?.cachedFor ?? "");
  if (!ref) return null;
  const parts = ref.split(".");
  const item = actor?.items?.get?.(parts[parts.indexOf("Item") + 1]) ?? null;
  const activity = item?.system?.activities?.get?.(parts[parts.indexOf("Activity") + 1]) ?? null;
  return item ? { item, activity } : null;
}

/**
 * Every way to cast a spell now, lowest level first: a slot of its level or higher (Pact Magic's beside the rest), or a
 * use of what it comes from. A cantrip has one.
 */
export function castOptions(actor, spell, activity = null) {
  const level = number(spell?.system?.level);
  if (level === 0) return [{ index: 0, level: 0, key: "", usable: true, uses: null, slot: false }];
  if (usesSlot(spell, activity)) {
    const method = String(spell?.system?.method ?? "");
    // a method can keep its slots to its own spells, or its spells to its own slots
    const fits = slot => slot.type === method || !(methodOf(spell)?.exclusive?.spells || config().spellcasting?.[slot.type]?.exclusive?.slots);
    return spellSlots(actor).filter(slot => slot.level >= level && fits(slot)).map((slot, index) => ({
      index, level: slot.level, key: slot.key, pact: slot.pact, name: slot.name, usable: slot.value > 0, uses: { value: slot.value, max: slot.max }, slot: true
    }));
  }
  const source = spellSource(actor, spell);
  const own = stockOf(actor, activity);
  const castAt = Math.max(level, number(source?.activity?.spell?.level, level));
  // a wand's charges past the first cast it at a higher level
  const steps = source?.activity ? Math.min(stepLimit(source.activity), MAX_LEVEL - castAt + 1) : 1;
  return Array.from({ length: Math.max(1, steps) }, (_, index) => {
    const scaling = castAt + index - level;
    const stock = [...own, ...(source?.activity ? stockOf(actor, source.activity, scaling) : [])];
    const short = stock.find(entry => !entry.enough);
    const shown = short ?? stock.find(entry => entry.max > 0) ?? null;
    return { index, level: castAt + index, key: steps > 1 ? `spell${castAt + index}` : "", usable: !short, uses: shown ? { value: shown.value, max: shown.max } : null, slot: false, slots: shown?.kind === "slots", from: source?.item?.name ?? "" };
  });
}

/** The option chosen in the composer, else the cheapest that can be cast. */
export function chosenOption(options, selections = {}) {
  const index = Number(selections?.castOption);
  return (Number.isInteger(index) ? options?.[index] : null) ?? options?.find(option => option.usable) ?? options?.[0] ?? null;
}

/**
 * A spell's activities, the ones that cast it first. The rest follow from it once it is cast (Hex's extra damage, the
 * burst of an Ice Knife) and take neither a slot nor any of the turn.
 */
export function spellActivities(spell) {
  const all = activitiesOf(spell).filter(activity => !activity.isHidden && !activity.isRider);
  const timed = all.filter(activity => activity.activation?.type);
  const casts = [...timed.filter(activity => kindOf(activity) !== "forward"), ...timed.filter(activity => kindOf(activity) === "forward")];
  return [...casts, ...all.filter(activity => !casts.includes(activity))];
}
