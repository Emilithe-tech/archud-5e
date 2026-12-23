/**
 * What using something takes: its uses, charges, spell slots, Hit Dice or points, what is left of them, and how much can
 * go into one use when dnd5e lets that be chosen (Lay on Hands' points, a wand's charges, the slot Font of Magic turns
 * into Sorcery Points). dnd5e calls the last one scaling: the first step is 1, and the rolls grow with each one more.
 */
import { number } from "./constants.mjs";
import { list } from "./dnd5e.mjs";

const MAX_SLOT = 9;
/** Up to this many steps are buttons; more are typed or stepped. */
const BUTTONS = 10;

const usesOf = thing => {
  const uses = thing?.uses ?? thing?.system?.uses;
  return uses && number(uses.max) > 0 ? { value: Math.max(0, number(uses.value, number(uses.max) - number(uses.spent))), max: number(uses.max) } : null;
};

/** An activity as it is this many steps above its first: more dice, more points, more charges spent. */
export function scaledActivity(activity, scaling = 0) {
  if (!scaling || typeof activity?.item?.clone !== "function") return activity;
  return activity.item.clone({ "flags.dnd5e": { scaling } }, { keepId: true })?.system?.activities?.get?.(activity.id) ?? activity;
}

/** What one entry of an activity's consumption takes at a step. Below 0 it gives something back. */
function costOf(target, scaling = 0) {
  const plain = Number(target.value ?? 1);
  if (Number.isFinite(plain) && (!scaling || target.scaling?.mode !== "amount")) return plain;
  try {
    const roll = target.resolveCost({ config: { scaling }, evaluate: false });
    if (roll.isDeterministic) return number(roll.evaluateSync().total);
  } catch { /* a formula it can't work out: by its sign, below */ }
  // rolled when it's used (the beads on a Necklace of Fireballs)
  return /^\s*-/.test(String(target.value)) ? -1 : 1;
}

/** The spell slot level one entry takes, or gives back, at a step. */
function levelOf(target, scaling = 0) {
  try { return Math.min(MAX_SLOT, Math.max(1, number(target.resolveLevel({ config: { scaling } }), 1))); } catch { return Math.min(MAX_SLOT, Math.max(1, number(target.target, 1) + (target.scaling?.mode === "level" ? scaling : 0))); }
}

/** What an activity uses up at a step, each with what is left and whether that is enough. What it gives back isn't listed. */
export function stockOf(actor, activity, scaling = 0) {
  if (scaling && list(activity?.consumption?.targets).some(target => /@scaling/.test(String(target.value)))) activity = scaledActivity(activity, scaling);
  const item = activity?.item;
  const out = [];
  let gives = false;
  for (const target of list(activity?.consumption?.targets)) {
    const cost = costOf(target, scaling);
    if (cost < 0) { gives = true; continue; }
    const need = cost;
    if (target.type === "itemUses") {
      const ref = String(target.target ?? "");
      const id = ref.includes("Item.") ? ref.split("Item.").pop().split(".")[0] : ref;
      const from = !ref ? item : actor?.items?.get?.(id) ?? list(actor?.identifiedItems?.get?.(ref))[0]
        ?? list(actor?.items).find(entry => [entry.system?.identifier, entry.identifier].includes(ref.split(":").pop()) || entry.flags?.core?.sourceId === ref || entry._stats?.compendiumSource === ref) ?? null;
      const uses = usesOf(from);
      if (uses) out.push({ kind: "uses", item: from, name: from.name, ...uses, need, enough: uses.value >= need });
      // a potion: the last use takes one from the stack
      else if (from && number(from.system?.quantity, 1) <= 0) out.push({ kind: "quantity", item: from, name: from.name, value: 0, max: 0, need: 1, enough: false });
    } else if (target.type === "activityUses") {
      const uses = usesOf(target.target ? item?.system?.activities?.get?.(target.target) : activity);
      if (uses) out.push({ kind: "uses", item, name: activity.name, ...uses, need, enough: uses.value >= need });
    } else if (target.type === "material") {
      const from = actor?.items?.get?.(target.target) ?? null;
      const left = number(from?.system?.quantity);
      if (from) out.push({ kind: "quantity", item: from, name: from.name, value: left, max: 0, need, enough: left >= need });
    } else if (target.type === "spellSlots") {
      const level = levelOf(target, scaling);
      const slot = actor?.system?.spells?.[`spell${level}`];
      out.push({ kind: "slots", item: null, name: "", level, value: Math.max(0, number(slot?.value)), max: Math.max(0, number(slot?.max)), need, enough: number(slot?.max) > 0 && number(slot?.value) >= need });
    } else if (target.type === "attribute") {
      const path = String(target.target ?? "").replace(/\.value$/, "");
      const pool = path.split(".").reduce((data, key) => data?.[key], actor?.system);
      if (pool && typeof pool === "object" && number(pool.max) > 0) {
        const left = number(pool.value, number(pool.max) - number(pool.spent));
        out.push({ kind: "attribute", item: null, name: path, value: left, max: number(pool.max), need, enough: left >= need });
      }
    } else if (target.type === "hitDice") {
      const hd = actor?.system?.attributes?.hd;
      if (hd) out.push({ kind: "hitDice", item: null, name: "", value: number(hd.value), max: number(hd.max), need, enough: number(hd.value) >= need });
    }
  }
  if (!out.length && !gives) {
    // uses the activity doesn't name: still what limits it (a monster's Recharge breath)
    const own = usesOf(activity) ?? null;
    if (own) out.push({ kind: "uses", item, name: activity.name, ...own, need: 0, enough: true });
  }
  return out;
}

/** "5–6" for an ability that recharges on a d6, "" for anything else. */
export function rechargeText(thing) {
  const recovery = list(thing?.uses?.recovery ?? thing?.system?.uses?.recovery).find(entry => entry?.period === "recharge");
  if (!recovery) return "";
  const from = number(recovery.formula, 6);
  return from >= 6 ? "6" : `${from}–6`;
}

/** The most steps an activity allows in one use, by its own limit alone. */
export function stepLimit(activity) {
  const scale = activity?.consumption?.scaling;
  if (!scale?.allowed) return 1;
  if (!scale.max) return Infinity;
  const plain = Number(scale.max);
  if (Number.isFinite(plain)) return Math.floor(plain);
  try { return Math.floor(number(globalThis.dnd5e.utils.simplifyBonus(scale.max, activity.getRollData({ deterministic: true })), 1)); } catch { return 1; }
}

/**
 * How much can go into one use, or null when there is nothing to choose: buttons for a few steps (a wand's charges, the
 * slot to turn into something else), a number for many (Lay on Hands).
 */
export function amountsOf(actor, activity) {
  if (!activity?.consumption?.scaling?.allowed || activity.isSpell) return null;
  const slots = list(activity.consumption.targets).find(target => target.type === "spellSlots" && target.scaling?.mode === "level") ?? null;
  const base = slots ? levelOf(slots) : 1;
  const limit = Math.min(stepLimit(activity), slots ? MAX_SLOT - base + 1 : Infinity);
  const first = stockOf(actor, activity);
  const pool = first.find(entry => entry.kind !== "slots") ?? null;
  const fixed = slots || Number.isFinite(Number(activity.consumption.scaling.max || NaN));
  if (limit <= BUTTONS && (fixed || !(pool?.max > BUTTONS))) {
    const options = Array.from({ length: Math.max(0, limit) }, (_, index) => {
      const stock = index ? stockOf(actor, activity, index) : first;
      const level = slots ? levelOf(slots, index) : 0;
      // a slot of a level the character hasn't got can be neither spent nor regained
      const none = Boolean(slots) && !(number(actor?.system?.spells?.[`spell${level}`]?.max) > 0);
      return { amount: index + 1, label: level || index + 1, level, none, usable: !none && stock.every(entry => entry.enough), slot: stock.find(entry => entry.kind === "slots") ?? null };
    }).filter(option => !option.none);
    return options.length > 1 ? { options, level: Boolean(slots), pool, max: options.length } : options.length && options[0].amount > 1 ? { options, level: Boolean(slots), pool, max: 1 } : null;
  }
  // many steps cost the same each: what the first two take says how far the rest go
  const second = stockOf(actor, activity, 1);
  const reach = first.map((entry, index) => { const each = number(second[index]?.need) - entry.need; return each > 0 ? Math.floor((entry.value - entry.need) / each) + 1 : Infinity; });
  const max = Math.max(1, Math.min(limit, 99, ...reach));
  return { options: null, level: false, pool, max };
}

/** The step picked in the composer, else the first there is enough for. */
export function chosenAmount(amounts, selections = {}) {
  const picked = Math.trunc(Number(selections?.amount)) || 0;
  if (!amounts) return 1;
  if (amounts.options) return (amounts.options.find(option => option.amount === picked) ?? amounts.options.find(option => option.usable) ?? amounts.options[0]).amount;
  return Math.min(amounts.max, Math.max(1, picked || 1));
}
