/**
 * What D&D content does to the turn. The dnd5e system says when a thing is used (its activation) but not how many
 * attacks the Attack action holds, what a creature's Multiattack is made of, or that Action Surge gives another action:
 * that is only in the text. This reads it, by the feature's identifier first (the same in the SRD, the Player's Handbook
 * and every other official module) and by its rules text otherwise, so a feature nobody has listed still works.
 *
 * Nothing here touches Foundry: plain items in, plain answers out.
 */
const list = value => Array.isArray(value) ? value : value && typeof value[Symbol.iterator] === "function" ? [...value] : value?.contents ?? [];
export const slugify = text => String(text ?? "").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export const identifierOf = item => String(item?.system?.identifier || item?.identifier || slugify(item?.name));

const NUMBERS = Object.freeze({ a: 1, an: 1, one: 1, once: 1, two: 2, twice: 2, three: 3, thrice: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 });
export const numberWord = word => NUMBERS[String(word ?? "").toLowerCase()] ?? (/^\d+$/.test(String(word ?? "")) ? Number(word) : null);

/** Rules text as a reader sees it: no tags, links by their label, references by their name. */
export function plainText(html) {
  return String(html ?? "")
    .replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/&(?:rsquo|lsquo|#39);/g, "'").replace(/[’‘]/g, "'")
    .replace(/<\/(?:p|li|h\d|div|tr|td|th)>/gi, " ").replace(/<[^>]*>/g, "")
    .replace(/[@&]\w+\[[^\]]*\]\{([^}]*)\}/g, "$1")
    .replace(/[@&]reference\[([^\]\s=|]+)[^\]]*\]/gi, (match, name) => name.replace(/^./, char => char.toUpperCase()))
    .replace(/\[\[[^\]]*\]\]\{([^}]*)\}/g, "$1").replace(/\[\[\/item\s+([^\]]*)\]\]/gi, "$1").replace(/\[\[[^\]]*\]\]/g, "")
    .replace(/@\w+\[[^\]]*\]/g, "").replace(/\s+/g, " ").trim();
}

const textOf = item => plainText(item?.system?.description?.value);

/* ---------- the Attack action ---------- */

/** Features that say how many attacks the Attack action holds, by identifier: SRD 5.1, SRD 5.2 and the official modules. */
const ATTACKS_BY_ID = Object.freeze({
  "extra-attack": 2, "two-extra-attacks": 3, "three-extra-attacks": 4, "thirsting-blade": 2, "devouring-blade": 3
});
const CLASS_STEP = /attacks? increases to (\w+) when you reach (\d+)\w* level in this class(?: and (?:to )?(\w+) when you reach (\d+)\w* level)?/i;
const TIMES = /attack (?:with [^.]{0,40}?)?(twice|two times|three times|thrice|four times|five times)[^.]{0,70}?instead of once|attack (twice|two times|three times|four times)[^.]{0,90}?(?:whenever|when) you take the attack action|make (two|three|four|five) attacks[^.]{0,40}?(?:whenever|when) you take the attack action/i;
/** "At 11th level, you can make three attacks …. At 17th level, you can make four.": the same feature growing with its class. */
const LEVEL_STEPS = /\bat (\d+)(?:st|nd|rd|th) level,? you can (?:make|attack) (\w+)/gi;

/** How many attacks one feature gives the Attack action, or 0 when it says nothing about it. */
export function attacksFrom(item, { classLevel = null } = {}) {
  if (!item) return 0;
  const text = textOf(item);
  const id = identifierOf(item);
  // ("Eldritch Invocations: Devouring Blade" is Devouring Blade)
  let count = ATTACKS_BY_ID[id] ?? ATTACKS_BY_ID[Object.keys(ATTACKS_BY_ID).find(key => key !== "extra-attack" && id.endsWith(`-${key}`))] ?? 0;
  const said = text.match(TIMES);
  if (said) count = Math.max(count, numberWord(String(said[1] ?? said[2] ?? said[3]).split(" ")[0]) ?? 0);
  if (!count) return 0;
  if (said?.[3]) for (const [, level, word] of text.matchAll(LEVEL_STEPS)) if ((Number(classLevel?.(item)) || 0) >= Number(level)) count = Math.max(count, numberWord(word) ?? 0);
  // SRD 5.1's Fighter: one feature that grows ("increases to three when you reach 11th level in this class")
  const step = text.match(CLASS_STEP);
  if (step) {
    const level = Number(classLevel?.(item)) || 0;
    if (level >= Number(step[2])) count = Math.max(count, numberWord(step[1]) ?? 0);
    if (step[4] && level >= Number(step[4])) count = Math.max(count, numberWord(step[3]) ?? 0);
  }
  return count;
}

/** The Attack action of a creature: how many attacks it holds and the feature that says so. */
export function attackAction(items, { classLevel = null, override = null } = {}) {
  let best = { count: 1, name: "", id: "" };
  for (const item of list(items)) {
    if (item?.type !== "feat") continue;
    const changed = Number(override?.(item)?.attackAction);
    const count = Number.isFinite(changed) && changed > 0 ? changed : attacksFrom(item, { classLevel });
    if (count > best.count) best = { count, name: String(item.name ?? ""), id: String(item.id ?? item._id ?? "") };
  }
  return best;
}

const REPLACE = /(?:replace|forgo|forego) (?:making )?(one|two|any|a|an|each)(?: or more)?(?: of)?(?: (?:your|the|those|these))?(?: \w+)? attacks?|in (?:place|lieu) of (one|two|any)(?: of)?(?: (?:your|the|those|these))? attacks?|instead of (one|two) of (?:your|the|those) attacks?/i;

/**
 * What can stand in for one of the Attack action's attacks: a Dragonborn's Breath Weapon, a cantrip (War Magic, the
 * College of Valor's and the Bladesinger's Extra Attack), a level 1 or 2 spell (Improved War Magic).
 */
export function attackSwaps(items) {
  const swaps = [];
  for (const item of list(items)) {
    if (!["feat", "race", "equipment", "weapon"].includes(item?.type)) continue;
    const text = textOf(item);
    const said = text.match(REPLACE);
    if (!said || /multiattack/i.test(item.name ?? "")) continue;
    if (!/attack action|those attacks|your attacks|the attacks/i.test(text)) continue;
    const near = text.slice(Math.max(0, said.index - 160), said.index + said[0].length + 170);
    const levels = near.match(/level (\d) or(?: level)? (\d)[^.]{0,20}spell/i);
    const cantrip = /cantrip/i.test(near);
    swaps.push({ itemId: String(item.id ?? item._id ?? ""), name: String(item.name ?? ""), count: numberWord(said[1] ?? said[2] ?? said[3]) ?? 1,
      cantrip, levels: levels ? [Number(levels[1]), Number(levels[2])] : null, self: !cantrip && !levels });
  }
  return swaps;
}

/** Features that let you attack as a bonus action, for the name beside that choice (Martial Arts, Polearm Master…). */
const BONUS_ATTACK = /(?:(?:make|making) (?:one|two|a|an|a single)(?: \w+){0,3} (?:attack|strike)[^.]{0,80}?(?:as|with) (?:a|your) bonus action|bonus action to (?:make|attack)[^.]{0,80}|as a bonus action[^.]{0,40}make (?:one|a|an|a single)(?: \w+){0,3} (?:attack|strike))/i;
export function bonusAttackSources(items) {
  return list(items).filter(item => item?.type === "feat").flatMap(item => {
    const text = textOf(item);
    if (!BONUS_ATTACK.test(text)) return [];
    const said = text.match(BONUS_ATTACK)?.[0] ?? "";
    // "use a bonus action to make two attacks" (Swift Quiver)
    return [{ itemId: String(item.id ?? item._id ?? ""), name: String(item.name ?? ""), unarmed: /unarmed strike/i.test(said), count: /\bmak(?:e|ing) two\b/i.test(said) ? 2 : 1 }];
  });
}

/**
 * Features that give another attack for nothing, once a turn, and that you don't use as anything themselves: Horde
 * Breaker, Stalker's Flurry, the claws of the Form of the Beast, Rapid Strike.
 */
const EXTRA_ATTACK = /\bonce (?:on each of your turns|per turn|(?:on|during) (?:your|a) turn|each turn)[^.]*?\byou can (?:choose to )?make (?:another|an additional|one additional|an extra|one extra|one more)(?: \w+){0,3} (?:attack|strike)(?! rolls?)[^.]*|\byou can (?:choose to )?(?:[^.]*? to )?make (?:another|an additional|one additional|an extra|one extra)(?: \w+){0,3} (?:attack|strike)(?! rolls?)[^.]*?\bas part of (?:that|the|this|the same|that same)(?: \w+)? action[^.]*/i;
const EXTRA_ATTACK_IDS = new Set(["horde-breaker", "rapid-strike", "stalkers-flurry", "disciple-of-war"]);
export function extraAttackSources(items, { rules = "modern" } = {}) {
  return list(items).filter(item => item?.type === "feat").flatMap(item => {
    const activities = list(item.system?.activities?.values?.() ?? Object.values(item.system?.activities ?? {}));
    // one it is used from (an activity that opens the attack itself) isn't given twice
    if (activities.some(activity => effectsOfUse(item, activity, { rules }).attacks)) return [];
    const said = textOf(item).match(EXTRA_ATTACK)?.[0] ?? "";
    if (said ? /bonus action|\breaction\b/i.test(said) : !EXTRA_ATTACK_IDS.has(identifierOf(item))) return [];
    return [{ itemId: String(item.id ?? item._id ?? ""), name: String(item.name ?? ""), first: /first (?:turn|round)/i.test(textOf(item)), same: /with the same weapon/i.test(textOf(item)) }];
  });
}

/**
 * Reactions beyond the one: a hydra's heads, a Marilith's on every turn, a Cavalier's Vigilant Defender. Only what is
 * always on (nothing to use), and only the creature's own.
 */
const EVERY_TURN = /one reaction on every turn|reaction that you can take once on every creature's turn/i;
const MORE_REACTIONS = /\b(an?|one|two|three|four|\d+) (?:extra|additional) reactions?\b|\b(?:extra|additional) reactions?\b[^.]*?equal to (?:your|its) (proficiency bonus|(\w+) modifier)/i;
export function reactionsFrom(items, { prof = 0, modifier = null } = {}) {
  const out = { extra: 0, everyTurn: false, names: [] };
  for (const item of list(items)) {
    if (item?.type !== "feat" || list(item.system?.activities?.values?.() ?? Object.values(item.system?.activities ?? {})).length) continue;
    const text = textOf(item);
    if (!/\breactions?\b/i.test(text)) continue;
    if (EVERY_TURN.test(text)) { out.everyTurn = true; out.names.push(String(item.name)); continue; }
    if (/\bfor each head\b/i.test(text)) {
      const heads = list(items).map(entry => textOf(entry).match(/\bhas (\w+) heads\b/i)?.[1]).map(numberWord).find(Boolean) ?? 5;
      out.extra += Math.max(0, heads - 1); out.names.push(String(item.name)); continue;
    }
    const sentence = text.split(/(?<=[.!?])\s+/).find(part => MORE_REACTIONS.test(part) && !/\b(?:target|ally|allies|friendly|creature of your choice)\b/i.test(part));
    const said = sentence?.match(MORE_REACTIONS);
    if (!said) continue;
    const count = said[1] ? numberWord(said[1]) ?? 1 : said[3] ? Math.max(1, Number(modifier?.(said[3].toLowerCase())) || 0) : Number(prof) || 0;
    if (count > 0) { out.extra += count; out.names.push(String(item.name)); }
  }
  return out;
}

/** Whether a creature shoots a Loading weapon as often as it attacks: Crossbow Expert, Gunner, a repeating weapon. */
export function ignoresLoading(items, weapon) {
  const base = String(weapon?.system?.type?.baseItem ?? "");
  const kind = /crossbow/i.test(base) ? /crossbow/i : /pistol|musket|rifle|shotgun|revolver|blunderbuss|firearm/i.test(`${base} ${list(weapon?.system?.properties).includes("fir") ? "firearm" : ""}`) ? /firearm|gun|pistol|musket/i : null;
  const says = item => /\bignores? the loading\b/i.test(textOf(item));
  if (says(weapon)) return true;
  return list(items).some(item => item?.type === "feat" && (says(item) ? !kind || kind.test(textOf(item)) : identifierOf(item) === (kind?.test("crossbow") ? "crossbow-expert" : "gunner")));
}

/** Several attack rolls from one use: Scorching Ray's rays, Eldritch Blast's beams, a Chromatic Orb that leaps. */
const SEVERAL = /separate (?:(?:ranged|melee|spell) )*attack|attack (?:roll )?(?:for|against) (?:each|any number)|for each (?:ray|beam|bolt|mote|missile)|\b(?:two|three|four|several|both|multiple) (?:[\w-]+ ){0,3}(?:rays|beams|bolts|motes|streaks)\b|\bleaps?\b|make (?:a new|another|a second) (?:(?:ranged|melee|spell) )*attack/i;
export const severalAttacks = item => SEVERAL.test(textOf(item));

/* ---------- what using a feature opens ---------- */

const ATTACKS_ON_USE = new RegExp(`\\b(?:you (?:can |may |then |immediately )*|(?:action|and|then|to) )(?:make|makes|making) (?:(another|(?:an?|one) (?:additional|extra)|\\d+|one|two|three|four|five|six)(?: (?:additional|extra|more))?(?: (?:melee|ranged|weapon|unarmed|spell))* (?:attacks?|strikes?)(?! rolls?))`, "i");
const ATTACK_EVERYONE = /make an? (?:melee|ranged)(?: weapon)? attack against (?:any number of|each) (?:creature|target)s?/i;
/** "any number of creatures within range": as many attacks as there are targets. */
export const MANY = 20;
/** The same by identifier, for a copy of the feature without its text. */
const ATTACKS_BY_USE = Object.freeze({ "rapid-strike": 1, "unleash-incarnation": 1, "horde-breaker": 1, "war-priest": 1, "war-magic": 1, "improved-war-magic": 1, "battle-magic": 1, "stalkers-flurry": 1 });
const EXTRA_ACTION = /(?:take|gain) (?:one|an) (?:additional|extra) action/i;
const nameHas = (name, word) => new RegExp(`(^|[^a-z])${word}([^a-z]|$)`, "i").test(name);

/** Features whose cost is only in their text: Quickened Spell is the bonus action the spell is cast with. */
export const KNOWN_COSTS = Object.freeze({ "quickened-spell": "bonus" });

const TAKES = /\b(?:take|takes|taking) (?:the |a )?((?:(?:dash|disengage|dodge|hide|help|search|ready|utilize|use an object)(?:,? (?:or|and) (?:the )?|, )?)+) actions?\b/gi;

/** What a feature's own activity is called when it has several (Monk's Focus: Flurry of Blows, Patient Defense…). */
const FOCUS = Object.freeze([
  [/flurry of blows/i, name => ({ attacks: /heighten/i.test(name) ? 3 : 2, unarmed: true })],
  [/patient defense/i, name => (/focus|ki/i.test(name) ? { disengage: true, dodge: true } : { disengage: true })],
  [/step of the wind/i, name => (/focus/i.test(name) ? { dash: true, disengage: true } : { dash: true })]
]);

/**
 * What using an activity changes besides its cost: attacks it opens (Flurry of Blows: 2 unarmed), another action
 * (Action Surge), the Dash's extra movement, Disengage and Dodge.
 */
export function effectsOfUse(item, activity = null, { rules = "modern" } = {}) {
  const id = identifierOf(item);
  const several = list(item?.system?.activities?.values?.() ?? Object.values(item?.system?.activities ?? {})).length > 1;
  const own = String(activity?.name ?? "");
  const name = several && own ? own : `${item?.name ?? ""} ${own}`;
  if (id === "monks-focus" || id === "ki" || /^(flurry-of-blows|patient-defense|step-of-the-wind)$/.test(id)) {
    const found = FOCUS.find(([pattern]) => pattern.test(name));
    if (!found) return {};
    // SRD 5.1: Patient Defense is the Dodge action, Step of the Wind a Disengage or a Dash
    if (id !== "monks-focus") return id === "patient-defense" ? { dodge: true } : id === "step-of-the-wind" ? { oneOf: ["dash", "disengage"] } : found[1](name);
    return found[1](name);
  }
  const out = {};
  if (id === "action-surge") out.actions = 1;
  if (id === "quickened-spell") out.spells = 1;
  if (several || !activity) {
    if (nameHas(name, "dash")) out.dash = true;
    if (nameHas(name, "disengage")) out.disengage = true;
    if (nameHas(name, "dodge")) out.dodge = true;
    if (nameHas(name, "hide") && several) out.hide = true;
  }
  const type = String(activity?.metadata?.like || activity?.type || "");
  const timed = ["bonus", "action", "reaction", "special"].includes(String(activity?.activation?.type ?? ""));
  const text = several ? plainText(activity?.description?.value ?? activity?.description?.chatFlavor) : textOf(item);
  if (!out.actions && EXTRA_ACTION.test(text) && !/legendary|lair/i.test(text) && ["special", "", "bonus"].includes(String(activity?.activation?.type ?? ""))) out.actions = 1;
  if (!several && type === "utility" && timed && !/multiattack/i.test(id)) {
    // "take the Dash, Disengage, or Hide action as a bonus action": the one there is, or a pick between them
    const takes = [...text.matchAll(TAKES)].filter(match => !/\b(when(?:ever)?|if|after|once|while)\b[^.]*$/i.test(text.slice(Math.max(0, match.index - 40), match.index)));
    const options = [...new Set(takes.flatMap(match => match[1].toLowerCase().match(/dash|disengage|dodge|hide/g) ?? []))];
    if (options.length === 1) out[options[0]] = true;
    else if (options.length) out.oneOf = options;
    else if (/\bmoves? up to (?:its|your|their) speed\b/i.test(text)) out.dash = true;
    const attacks = text.match(ATTACKS_ON_USE);
    const count = ATTACK_EVERYONE.test(text) ? MANY : attacks ? numberWord(attacks[1]) ?? 1 : text ? 0 : ATTACKS_BY_USE[id] ?? 0;
    if (count) Object.assign(out, { attacks: count, unarmed: /unarmed/i.test(attacks?.[0] ?? "") });
  }
  return out;
}

/* ---------- Multiattack ---------- */

const LINK = /\[\[\/(?:item|attack|activity)\s+([^\]]*)\]\](?:\{([^{}[\]]*)\})?|@UUID\[([^\]]*)\](?:\{([^{}[\]]*)\})?/gi;
const singular = word => String(word ?? "").replace(/ies$/i, "y").replace(/(s|x|z|ch|sh)es$/i, "$1").replace(/([^s])s$/i, "$1");
const same = (a, b) => { const one = slugify(a), two = slugify(b); return Boolean(one && two) && (one === two || slugify(singular(a)) === slugify(singular(b))); };

/**
 * A creature's Multiattack: how many attacks, which ones, what else it uses, and what can stand in for an attack.
 * `items` are the creature's own, to put names on the text's links. Null when the text holds no attacks.
 *
 *   "makes three attacks: one with its Bite and two with its Claws"       → 3: Bite ×1, Claws ×2
 *   "makes two attacks, using Scratch or Longbow in any combination"      → 2: Scratch or Longbow ×2
 *   "makes three Rend attacks. It can replace one attack with a use of X" → 3: Rend ×3, X for one of them
 *   "can use its Frightful Presence. It then makes three attacks: …"      → uses Frightful Presence too
 */
export function readMultiattack(html, items = [], { summonLevel = 0 } = {}) {
  const refs = [];
  const own = list(items);
  const find = (ref, label) => {
    const target = String(ref ?? "").trim();
    // ".mmClaw000.Activity.x", ".mmClaw000", "Actor.x.Item.mmClaw000", "Claw"
    const parts = target.replace(/^\./, "").split(".");
    const id = parts.includes("Item") ? parts[parts.indexOf("Item") + 1] : target.startsWith(".") ? parts[0] : "";
    return own.find(item => id && String(item.id ?? item._id) === id) ?? own.find(item => same(item.name, label)) ?? own.find(item => same(item.name, target)) ?? null;
  };
  const mark = (ref, label) => {
    const item = find(ref, label);
    const spell = /spells?/i.test(String(ref ?? "")) && !item;
    refs.push({ id: String(item?.id ?? item?._id ?? ""), name: String(item?.name ?? label ?? ref ?? ""), spell });
    return ` «${refs.length - 1}» `;
  };
  let text = String(html ?? "").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/[’‘]/g, "'").replace(/<\/(?:p|li)>/gi, ". ").replace(/<[^>]*>/g, "")
    .replace(/\[\[lookup[^\]]*\]\](?:\{([^{}[\]]*)[}\]])?/gi, (match, label) => label ?? "creature")
    .replace(LINK, (match, ref, label, uuid, uuidLabel) => mark(ref ?? uuid, label ?? uuidLabel))
    .replace(/&reference\[[^\]]*\](?:\{[^}]*\})?/gi, "").replace(/\s+/g, " ").replace(/([a-z»)])\.(?=[A-Z])/g, "$1. ").trim();
  // names written out plainly ("three Slam attacks", "one with its bite")
  const names = own.filter(item => ["weapon", "feat", "spell"].includes(item?.type) && !/multiattack/i.test(item.name ?? "")).sort((a, b) => String(b.name).length - String(a.name).length);
  for (const item of names) {
    const base = String(item.name).replace(/\s*\([^)]*\)\s*$/, "").trim();
    // (a legendary action called "Attack" isn't what "makes two attacks" means)
    if (base.length < 3 || /^(attack|attacks|move|monster|creature)$/i.test(base)) continue;
    const pattern = new RegExp(`(^|[^«\\w])(${singular(base).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:e?s)?)(?=[^\\w]|$)`, "gi");
    text = text.replace(pattern, (match, before) => { refs.push({ id: String(item.id ?? item._id ?? ""), name: String(item.name), spell: item.type === "spell" }); return `${before} «${refs.length - 1}» `; });
  }
  text = text.replace(/\s+/g, " ");
  const at = piece => [...String(piece ?? "").matchAll(/«(\d+)»/g)].map(match => refs[Number(match[1])]).filter(Boolean);

  const parts = [], uses = [], swaps = { count: 0, refs: [], any: false };
  let count = 0;
  const number = "(\\d+|an?|one|two|three|four|five|six|seven|eight)";
  for (const sentence of text.split(/(?<=[.!?])\s+(?=[A-Z«(])|(?<=\))\s+(?=[A-Z])/)) {
    const swap = sentence.match(/replace (one|any|two|each|the|a|an|either|both)\b(.*?)\bwith\b(.*)/i);
    const instead = sentence.match(/(?:in place of|instead of|in lieu of) (?:its |the |one |any |a |either |both )/i);
    if (swap) {
      swaps.refs.push(...at(swap[3]));
      swaps.any ||= /any|each/i.test(swap[1]);
      swaps.count = Math.max(swaps.count, numberWord(swap[1]) ?? 1);
      if (/spellcasting/i.test(swap[3])) swaps.spells = true;
      continue;
    }
    // "three Tentacle attacks, each of which it can replace with one use of Fling"
    const each = sentence.match(/each of which .{0,20}replace with(.*)/i);
    if (each) { swaps.refs.push(...at(each[1])); swaps.any = true; }
    if (instead && count) {
      const first = instead.index > 3 ? sentence.slice(0, instead.index) : sentence.slice(instead[0].length).replace(/^.*?\b(?:it|they|he|she)\b(?: can)?/i, "");
      swaps.refs.push(...at(first));
      swaps.count = Math.max(swaps.count, 1);
      if (/spellcasting|\bcasts?\b[^.]*\b(?:spell|cantrip)/i.test(first)) swaps.spells = true;
      continue;
    }
    // "Alternatively, it can use its Radiant Bolt twice.": in place of all of them
    const other = count && /\b(?:alternatively|or it can)\b/i.test(sentence) && !/\battacks?\b/i.test(sentence) ? at(sentence) : [];
    if (other.length) { swaps.refs.push(...other); swaps.any = true; continue; }
    // "It can use its Frightful Presence." / "… and uses Dreadful Glare or X" / "uses Antennae twice"
    for (const used of (each ? "" : sentence).matchAll(/\b(?:uses?|using)\b(?! .{0,40}in any combination)((?:(?!\bmakes?\b|\battacks?\b)[^.;])*)/gi)) {
      const found = /^\s*(?:its?\b|the\b|their\b|either\b)?/i.test(used[1]) ? at(used[1]) : [];
      const before = sentence.slice(0, used.index);
      if (!found.length || /attacks?,\s*$/i.test(before)) continue;
      uses.push({ count: /\btwice\b/i.test(used[1]) ? 2 : /three times/i.test(used[1]) ? 3 : 1, refs: found });
    }
    // "makes one melee attack and casts a cantrip", "casts a spell and uses its bite"
    const casts = sentence.match(/\bcasts? (?:a|an|one)\b(?: [\w-]+){0,2}? (spell|cantrip)\b/i);
    if (casts && count && /\b(?:alternatively|instead|or it)\b/i.test(sentence)) swaps.spells = true;
    else if (casts && !/\bcan cast\b/i.test(sentence)) uses.push({ count: 1, refs: [], spell: casts[1].toLowerCase() });
    if (!new RegExp(`\\battacks?\\b|\\bwith its\\b|\\bmakes? ${number} «|\\bbites?\\b`, "i").test(sentence)) continue;
    // alternatives: "two Longsword attacks or two Longbow attacks", "or it makes three Slam attacks if …"
    const options = sentence.split(new RegExp(`,?\\s+or (?=(?:it )?(?:can )?(?:makes? |throws? |casts? )?${number} (?:(?:[\\w'«»-]+ ){0,5}attacks?\\b|«|with\\b|(?:[\\w-]+ )?(?:spell|cantrip)\\b)|(?:it )?(?:attacks )?(?:once|twice|\\w+ times) with\\b)`, "i")).filter(piece => piece && /attack|«/i.test(piece));
    let bestCount = 0, bestParts = [];
    const everyRef = [];
    for (const option of options) {
      const { total, found } = readAttacks(option, at, number);
      everyRef.push(...found.flatMap(part => part.refs));
      if (total > bestCount) { bestCount = total; bestParts = found; }
    }
    if (!bestCount) continue;
    if (options.length > 1 && everyRef.length) bestParts = [{ count: bestCount, refs: uniqueRefs(everyRef) }];
    if (count && /\b(?:alternatively|or it can|instead)\b|^in .{0,30}\bform\b/i.test(sentence)) {
      // another way to spend the same Multiattack: the longer one's number, everything either names
      const all = uniqueRefs([...parts, ...bestParts].flatMap(part => part.refs));
      count = Math.max(count, bestCount);
      parts.splice(0, parts.length, { count, refs: all });
      continue;
    }
    if (count && /\bas a bonus action\b/i.test(sentence)) continue;
    if (count && /\bcan (?:also )?make\b/i.test(sentence)) {
      // "it can also make a Shortsword attack" adds one; "if it is mounted, it can make two Lance attacks" is the same attacks
      const known = new Set(parts.flatMap(part => part.refs.map(ref => ref.id || ref.name)));
      const again = everyRef.length > 0 && everyRef.every(ref => known.has(ref.id || ref.name)) && !/\b(?:also|extra|additional|another)\b/i.test(sentence);
      if (again) { count = Math.max(count, bestCount); continue; }
      count += bestCount; parts.push(...bestParts); continue;
    }
    if (count) continue;
    count = bestCount;
    parts.push(...bestParts);
  }
  const loose = !count && (text.match(/\bmakes? (?:(\d*)d(\d+)|as many) ((?:«\d+» ?|or |and )+)attacks?/i) ?? text.match(/()()\b(?:once )?((?:«\d+» ?)?)(?:bites? )?once with each of its heads/i));
  if (loose) {
    // "makes 1d4 Rotting Touch attacks" (the most it can be); "as many Bite attacks as it has heads" (a hydra starts with five)
    count = loose[2] ? (Number(loose[1]) || 1) * Number(loose[2]) : 5;
    parts.push({ count, refs: uniqueRefs(at(loose[3])) });
  }
  if (!count && /number of/i.test(text) && /attacks?/i.test(text)) {
    // a summoned spirit: "a number of Rend attacks equal to half the spell's level (round down)"
    count = Math.max(1, Math.floor((Number(summonLevel) || 4) / 2));
    parts.push({ count, refs: uniqueRefs(at(text.split(/number of/i)[1]?.split(/attacks?/i)[0])) });
  }
  if (!count && !uses.length) return null;
  const named = new Set(parts.flatMap(part => part.refs.map(ref => ref.id || ref.name)));
  return {
    count, parts: parts.map(part => ({ count: part.count, refs: uniqueRefs(part.refs) })),
    uses: uses.map(use => ({ ...use, refs: uniqueRefs(use.refs).filter(ref => !named.has(ref.id || ref.name)) })).filter(use => use.refs.length || use.spell),
    swaps: swaps.refs.length || swaps.spells ? { count: swaps.any ? count : Math.max(1, swaps.count), refs: uniqueRefs(swaps.refs), spells: Boolean(swaps.spells) } : null
  };
}

function uniqueRefs(refs) {
  return [...new Map(refs.map(ref => [ref.id || slugify(ref.name), ref])).values()];
}

/** One way of attacking in a Multiattack's sentence: its total and what it is made of. */
function readAttacks(sentence, at, number) {
  const counted = new RegExp(`\\b${number} (?:[\\w'«»-]+ ){0,5}attacks?\\b`, "i");
  const verb = /\bmakes?\b/i.test(sentence) || counted.test(sentence) ? null
    : sentence.match(/\b(?:attacks|bites) (?:once|twice|thrice|\w+ times|with|two different targets)\b.*$/i) ?? sentence.match(/^(?:once|twice|thrice|\w+ times) with\b.*$/i) ?? sentence.match(/\battacks\.?$/i);
  if (verb) return readVerb(sentence, at);
  const text = sentence.replace(/,?\s*each of which .*$/i, "").replace(/,? and (?:may|can) use a bonus action.*$/i, "");
  // "two attacks, only one of which can be a Bite": two of anything
  const free = text.match(new RegExp(`\\b${number} (?:(?:melee|ranged|weapon|or) )*attacks?,?\\s+(?:but )?(?:only |no more than |neither |none |${number} of which )`, "i"));
  if (free) return { total: numberWord(free[1]) ?? 0, found: [{ count: numberWord(free[1]) ?? 0, refs: [] }] };
  const parts = readParts(text, at);
  const named = parts.filter(part => part.refs.length);
  // "three attacks: one with its Bite and two with its Claws": the first number is the sum of the others
  const [first, ...rest] = parts;
  const colon = /attacks?\s*[:—]/i.test(text);
  if (first?.attack && !first.refs.length && rest.length && (colon || (rest.every(part => !part.attack) && rest.reduce((sum, part) => sum + part.count, 0) === first.count))) {
    return { total: first.count, found: named.length ? named : [{ count: first.count, refs: [] }] };
  }
  const found = /\bor one of each\b/i.test(text) ? [{ count: Math.max(...parts.map(part => part.count)), refs: named.flatMap(part => part.refs) }] : parts;
  return { total: found.reduce((sum, part) => sum + part.count, 0), found: found.map(({ count, refs }) => ({ count, refs })) };
}

const NOT_ATTACKS = new Set(["against", "with", "to", "of", "on", "in", "by", "replace", "each", "per", "than", "for", "at", "is", "within", "until", "from", "using", "has"]);
/** Every "two Claw attacks", "one Bite" and "one with its Tail" of a sentence, in order. */
function readParts(text, at) {
  const words = text.match(/«\d+»|[\w'’-]+|[.;]/g) ?? [];
  const parts = [];
  let part = null, open = !/\bmakes?\b/i.test(text) || !/\buses?\b/i.test(text.split(/\bmakes?\b/i)[0]);
  words.forEach((word, index) => {
    const low = word.toLowerCase();
    if (/^makes?$/.test(low)) { open = true; part = null; return; }
    if (/^(?:use[sd]?|casts?|if|[.;])$/.test(low)) { open = false; part = null; return; }
    if (!open) return;
    const count = numberWord(low);
    const before = words.slice(Math.max(0, index - 2), index).join(" ").toLowerCase();
    if (count !== null && !["once", "twice"].includes(low) && !/^number$/i.test(words[index + 1] ?? "") && (/^(?:up to|combination of)$/.test(before) || !NOT_ATTACKS.has(before.split(" ").at(-1)))) {
      part = { count, refs: [], attack: false, with: /^(?:with|using)$/i.test(words[index + 1] ?? "") };
      parts.push(part);
      return;
    }
    if (!part) return;
    if (/^attacks?$/.test(low)) part.attack = true;
    else if (word.startsWith("«")) part.refs.push(...at(word));
  });
  return parts.filter(entry => entry.attack || entry.refs.length || entry.with);
}

/** "attacks once with its bite and twice with its claws", "attacks three times", "gores once and attacks twice with its axe" */
function readVerb(sentence, at) {
  const times = word => (/^once$/i.test(word) ? 1 : numberWord(String(word).split(" ")[0]) ?? 1);
  const text = sentence.replace(/^.*?\b(?:uses?|casts?)\b.*?\bthen\b/i, "").replace(/,?(?: and)?(?: then)? (?:uses?|casts?|drops?) .*$/i, "");
  const found = [];
  let pending = 0, each = 0;
  const loose = () => { if (pending) found.push({ count: pending, refs: [] }); pending = 0; };
  for (const token of text.matchAll(/«\d+»s? (once|twice|thrice|\w+ times)\b|\b(once|twice|thrice|\w+ times)\b|«(\d+)»|\beach of\b/gi)) {
    if (token[1]) { loose(); found.push({ count: times(token[1]), refs: at(token[0]) }); }
    else if (token[2]) { loose(); pending = times(token[2]); }
    else if (token[3]) { found.push({ count: pending || 1, refs: at(token[0]) }); pending = 0; } else each = 2;
  }
  loose();
  if (!found.length) found.push({ count: 1, refs: [] });
  if (each && found.length === 1) found[0].count = Math.max(found[0].count, each);
  return { total: found.reduce((sum, part) => sum + part.count, 0), found };
}

/** The creature's Multiattack item and what it reads as; null without one. */
export function multiattackOf(items, { summonLevel = 0, override = null } = {}) {
  const all = list(items);
  const item = all.find(entry => entry?.type === "feat" && (identifierOf(entry) === "multiattack" || /^multiattack\b/i.test(String(entry.name ?? ""))));
  if (!item) return null;
  const read = readMultiattack(item.system?.description?.value, all, { summonLevel });
  const changed = Number(override?.(item)?.attacks);
  const base = read ?? { count: 0, parts: [], uses: [], swaps: null };
  if (Number.isFinite(changed) && changed > 0 && changed !== base.count) return { item, read: { ...base, count: changed, parts: [{ count: changed, refs: uniqueRefs(base.parts.flatMap(part => part.refs)) }] } };
  return { item, read: base };
}
