/**
 * dnd5e's text as its reader sees it: the inline links, rolls and lookups its own cards fill in ("[[/save]]" → "DC 21
 * Dexterity", "[[/damage average]]" → "59 (17d6) Fire"), as plain words.
 */
import { abilityLabel, activitiesOf, config, configLabel, damageLabel, kindOf, list } from "./dnd5e.mjs";

const D = key => `ARCHUD.ActionHud.DnD.${key}`;
const L = key => globalThis.game?.i18n?.localize?.(key) ?? key;
const F = (key, data) => globalThis.game?.i18n?.format?.(key, data) ?? key;
const titleCase = value => String(value ?? "").replace(/(^|[-\s])\w/g, match => match.toUpperCase()).replace(/-/g, " ");
const property = (data, path) => String(path).split(".").reduce((value, key) => value?.[key], data);
const words = inner => String(inner).trim().split(/\s+/).filter(Boolean);
const STYLES = { lowercase: text => text.toLowerCase(), uppercase: text => text.toUpperCase(), capitalize: text => text.replace(/^./, char => char.toUpperCase()) };

const CHECK_WORDS = new Set(["long", "short", "passive", "extended"]);
/** "Strength (Athletics) or Dexterity (Acrobatics)" in the reader's language. */
function anyOf(names) {
  if (names.length < 2) return names[0] ?? "";
  try { return new Intl.ListFormat(globalThis.game?.i18n?.lang || "en", { type: "disjunction" }).format(names); } catch { return names.join("/"); }
}

const isType = key => key in (config().damageTypes ?? {}) || key in (config().healingTypes ?? {});

/** What an activity deals, by attack mode (a weapon in two hands), with every type each part can have. */
function damageParts(activity, mode) {
  try {
    const rolls = activity?.getDamageConfig?.(mode ? { attackMode: mode } : {})?.rolls;
    const simple = globalThis.dnd5e?.dice?.simplifyRollFormula;
    if (rolls?.length && simple) return rolls.map(roll => ({
      formula: simple(globalThis.Roll.replaceFormulaData(list(roll.parts).join(" + "), roll.data ?? {}), { preserveFlavor: false }) ?? "",
      types: list(roll.options?.types?.length ? roll.options.types : [roll.options?.type]).filter(Boolean)
    })).filter(part => part.formula);
  } catch { /* its labels say the same, without the mode */ }
  return list(activity?.labels?.damage).map(part => ({ formula: String(part.formula ?? ""), types: [part.damageType].filter(Boolean) }));
}

/** What a formula rolls on average: "17d6" → 59. */
export function averageOf(formula) {
  let total = 0;
  const flat = String(formula).replace(/\s+/g, "").replace(/−/g, "-").replace(/([+-]?)(\d*)d(\d+)/gi, (match, sign, count, faces) => {
    total += (sign === "-" ? -1 : 1) * (Number(count) || 1) * (Number(faces) + 1) / 2;
    return "";
  });
  if (/[^\d+\-]/.test(flat)) return null;
  for (const [, sign, number] of flat.matchAll(/([+-]?)(\d+)/g)) total += (sign === "-" ? -1 : 1) * Number(number);
  return Math.floor(total);
}

/* ---------- text kept in another document ---------- */

const pages = new Map();
const reading = new Set();
const resolveNow = uuid => { try { return globalThis.fromUuidSync?.(uuid, { strict: false }) ?? null; } catch { return null; } };
const escaped = text => String(text ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;");

/** A document's own text: a journal page's, an item's, an activity's, an effect's, or a table's rows. */
function documentText(doc) {
  switch (doc?.documentName) {
    case "JournalEntryPage": return String(doc.text?.content || doc.system?.description?.value || doc.system?.tooltip || "");
    case "Item": return doc.system?.identified === false && !globalThis.game?.user?.isGM ? String(doc.system.unidentified?.description ?? "") : String(doc.system?.description?.value ?? "");
    case "ActiveEffect": return String(doc.description ?? "");
    case "RollTable": return `${doc.description ?? ""}<table>${list(doc.results).map(row => `<tr><td>${row.range?.[0] === row.range?.[1] ? row.range?.[0] : `${row.range?.[0]}–${row.range?.[1]}`}</td><td>${[row.name ? escaped(row.name) : "", row.description ?? ""].filter(Boolean).join(" ")}</td></tr>`).join("")}</table>`;
    case "Actor": case "JournalEntry": case "Scene": return "";
    default: return String(doc?.description?.value || doc?.description?.chatFlavor || "");
  }
}

/**
 * The text of a document by its uuid. What's in the world is read each time; a compendium's is asked for the first time
 * and kept, and the HUD is refreshed once it is there.
 */
export function pageText(uuid) {
  if (!uuid) return "";
  if (!String(uuid).startsWith("Compendium.")) return documentText(resolveNow(uuid));
  if (pages.has(uuid)) return pages.get(uuid).text;
  const page = { text: "", name: "" };
  pages.set(uuid, page);
  const read = Promise.resolve(globalThis.fromUuid?.(uuid)).then(doc => {
    Object.assign(page, { text: documentText(doc), name: String(doc?.name ?? "") });
    if (page.text || page.name) globalThis.game?.arcHud?.refresh?.(["main"]);
  }).catch(() => {}).finally(() => reading.delete(read));
  reading.add(read);
  return "";
}

const nameOf = uuid => (String(uuid).startsWith("Compendium.") ? pages.get(uuid)?.name : resolveNow(uuid)?.name) ?? "";

/** What a rule is called: "DifficultTerrain" → "Difficult Terrain", "skill=acr" → "Acrobatics". Its page knows; until that is read, its key does. */
const RULE_TABLES = { condition: "conditionTypes", skill: "skills", ability: "abilities", damage: "damageTypes", creatureType: "creatureTypes", areaOfEffect: "areaTargetTypes", spellSchool: "spellSchools", weaponMastery: "weaponMasteries", spellComponent: "itemProperties", spellTag: "itemProperties" };
function ruleName(inner) {
  const named = Object.fromEntries([...String(inner).matchAll(/(\w+)=(?:"([^"]*)"|(\S+))/g)].map(([, name, quoted, plain]) => [name, quoted ?? plain]));
  const type = Object.keys(named).find(name => name === "rule" || name in RULE_TABLES) ?? "";
  const typed = type ? named[type] : String(inner).replace(/\w+=(?:"[^"]*"|\S+)/g, "").replace(/"/g, "").trim();
  const key = typed.toLowerCase().replace(/[^a-z0-9]/g, "");
  const tables = RULE_TABLES[type] ? [RULE_TABLES[type]] : type === "rule" ? [] : Object.values(RULE_TABLES);
  for (const table of tables) {
    const found = Object.keys(config()[table] ?? {}).find(entry => entry.toLowerCase() === key || String(config()[table][entry]?.fullKey ?? "").toLowerCase() === key);
    if (found) return configLabel(table, found);
  }
  const rule = config().rules?.[key];
  const page = String(rule?.reference ?? (typeof rule === "string" ? rule : ""));
  if (page) pageText(page);
  return (page && nameOf(page)) || titleCase(typed.replace(/([a-z])([A-Z])/g, "$1 $2"));
}

/** The short key of an ability or skill a text gives by either name: "wisdom" → "wis", "perception" → "prc". */
function keyIn(table, name) {
  const entries = config()[table] ?? {};
  const key = String(name ?? "").toLowerCase();
  return key in entries ? key : Object.keys(entries).find(entry => String(entries[entry]?.fullKey ?? "").toLowerCase() === key) ?? "";
}

/** A skill, tool or ability as dnd5e writes it in a text: "Wisdom (Perception)", "Dexterity (Thieves' Tools)". */
function checkName(key, ability = "") {
  const skill = keyIn("skills", key), own = keyIn("abilities", key);
  const label = skill ? configLabel("skills", skill) : own ? "" : toolName(key) || titleCase(key);
  const by = ability || config().skills?.[skill]?.ability || own;
  return label && by ? `${abilityLabel(by)} (${label})` : label || abilityLabel(by);
}
function toolName(key) {
  try { return String(globalThis.dnd5e?.documents?.Trait?.keyLabel?.(key, { trait: "tool" }) ?? ""); } catch { return ""; }
}

/** Whether a text is still being fetched, and a promise for when it's there (a text can hold another). */
export const textsPending = () => reading.size > 0;
export const textsRead = async () => { while (reading.size) await Promise.all([...reading]); };

/** Notes about the compendium itself (its license, how to use its templates) that dnd5e marks "hide-in-embed" aren't rules. */
const NOTES = /<(p|div|section|h\d)\b[^>]*\bhide-in-embed\b[^>]*>[\s\S]*?<\/\1>/gi;

/** Text with what it embeds from other documents put in its place: "@Embed[uuid inline]", as dnd5e's conditions have. */
export function withEmbeds(html, depth = 0) {
  return String(html ?? "").replace(NOTES, "").replace(/@Embed\[\s*([^\]\s]+)([^\]]*)\](?:\{([^}]*)\})?/gi, (match, uuid, options, label) => {
    if (depth > 3 || /hide-in-embed/.test(options)) return "";
    const text = withEmbeds(pageText(uuid), depth + 1);
    if (label && text && /\.RollTable\./.test(uuid)) return `<h4>${escaped(label)}</h4>${text}`;
    const name = text && /nameStyle=/i.test(options) ? label || nameOf(uuid) : "";
    if (!name) return text;
    const lead = `<strong>${escaped(name)}.</strong> `;
    return /^\s*<p[^>]*>/i.test(text) ? text.replace(/^\s*<p[^>]*>/i, open => `${open}${lead}`) : `${lead}${text}`;
  });
}

/** The text's reader for one item: its own activities and numbers fill in what the text leaves out. */
export function readable(text, item = null) {
  const activities = item ? activitiesOf(item) : [];
  const pick = (id, ...types) => (id ? activities.find(entry => (entry.id ?? entry._id) === id) : null) ?? activities.find(entry => types.some(type => (typeof type === "function" ? type(entry) : kindOf(entry) === type))) ?? null;
  const dataOf = activity => {
    try { return (activity ? activity.getRollData?.()?.activity ?? activity : item?.getRollData?.() ?? item?.actor?.getRollData?.()) ?? {}; } catch { return {}; }
  };
  const value = (path, activity = null) => {
    const found = property(dataOf(activity), String(path).replace(/^@/, "")) ?? (activity ? property(activity, String(path).replace(/^@/, "")) : undefined);
    return found === undefined || found === null || (typeof found === "object" && String(found) === "[object Object]") ? "" : String(found);
  };
  const filled = formula => String(formula ?? "").replace(/@([\w.-]+)/g, (match, path) => value(path) || match);
  // a DC that needs someone else's numbers (the caster's, on an effect) is left out
  const dcOf = text => { const dc = filled(text); return dc.includes("@") ? "" : dc; };
  const parse = inner => {
    const parts = words(inner);
    const named = Object.fromEntries(parts.filter(part => part.includes("=")).map(part => [part.slice(0, part.indexOf("=")).toLowerCase(), part.slice(part.indexOf("=") + 1).replace(/^"|"$/g, "")]));
    return { named, loose: parts.filter(part => !part.includes("=")) };
  };
  const damageOf = (formula, types, average) => {
    const mean = average ? averageOf(formula) : null;
    const label = anyOf(String(types ?? "").split(/[|/]/).filter(Boolean).map(damageLabel));
    return [mean === null || String(mean) === String(formula) ? formula : `${mean} (${formula})`, label].filter(Boolean).join(" ");
  };
  const say = {
    save(inner) {
      const { named, loose } = parse(inner);
      const activity = pick(named.activity, entry => Boolean(entry.save) || kindOf(entry) === "save");
      const about = named.ability ?? loose.filter(entry => keyIn("abilities", entry)).join("|");
      const abilities = about ? about.split(/[|/]/).map(entry => keyIn("abilities", entry) || entry) : list(activity?.save?.ability);
      const dc = dcOf(named.dc ?? loose.find(entry => /^\d+$/.test(entry)) ?? "") || activity?.save?.dc?.value;
      return [dc ? `DC ${dc}` : "", abilities.map(abilityLabel).join("/"), named.format === "long" || loose.includes("long") ? L(D("SavingThrow")) : ""].filter(Boolean).join(" ");
    },
    check(inner) {
      const { named, loose } = parse(inner);
      const asked = named.skill ?? named.tool ?? named.ability ?? loose.find(entry => !/^\d+$/.test(entry) && !CHECK_WORDS.has(entry));
      const activity = named.activity || asked === undefined ? pick(named.activity, "check") : null;
      const dc = dcOf(named.dc ?? loose.find(entry => /^\d+$/.test(entry)) ?? "") || activity?.check?.dc?.value;
      const said = loose.filter(entry => !/^\d+$/.test(entry) && !CHECK_WORDS.has(entry));
      const split = text => String(text ?? "").split(/[|/]/).filter(Boolean);
      const own = list(activity?.check?.associated);
      const keys = [named.skill, named.tool].flatMap(split).concat(said.flatMap(split).filter(entry => !keyIn("abilities", entry)));
      const about = keys.length ? keys : named.ability || said.length ? [] : own;
      const abilities = split(named.ability).concat(said.flatMap(split)).map(entry => keyIn("abilities", entry)).filter(Boolean);
      if (!abilities.length && !keys.length) abilities.push(...split(activity?.check?.ability?.value ?? activity?.check?.ability));
      const names = about.length ? about.map(key => checkName(key, abilities.length === 1 ? abilities[0] : "")) : abilities.map(key => checkName(key));
      const long = names.length && (named.format === "long" || loose.includes("long"));
      return [dc ? `DC ${dc}` : "", anyOf([...new Set(names)]), long ? L(D("Check")) : ""].filter(Boolean).join(" ");
    },
    attack(inner) {
      const { named, loose } = parse(inner);
      const activity = pick(named.activity, "attack");
      const hit = loose.find(entry => /^[+-]?\d+$/.test(entry)) ?? activity?.labels?.toHit ?? "";
      if (!loose.includes("extended") && named.format !== "extended") return hit;
      const kinds = list(activity?.validAttackTypes).map(type => configLabel("attackTypes", type)).filter(Boolean);
      const kind = anyOf(kinds) || L(D(String(activity?.actionType ?? "").startsWith("r") ? "Text.Ranged" : "Text.Melee"));
      const where = String(activity?.getRangeLabel?.() || activity?.labels?.range || item?.labels?.range || "");
      return `${F(D("Text.Attack"), { kind, bonus: hit })}${where ? `, ${where}` : ""}`;
    },
    damage(inner) {
      const { named, loose } = parse(inner);
      const extended = loose.includes("extended") || named.format === "extended";
      const average = extended || loose.includes("average") || "average" in named;
      const formula = named.formula ?? loose.filter(entry => /\d|[+*/()-]|@/.test(entry) && !isType(entry)).join(" ");
      let said = "";
      if (formula) said = damageOf(filled(formula), named.type ?? loose.filter(isType).join("|"), average);
      else {
        const activity = pick(named.activity, entry => list(entry.damage?.parts).length > 0 || kindOf(entry) === "attack", "damage", "heal");
        said = damageParts(activity, named.attackmode ?? loose.find(entry => entry in (config().attackModes ?? {}))).map(part => damageOf(part.formula.replace(/\s*([+-])\s*/g, " $1 ").trim(), part.types.join("|"), average)).filter(Boolean).join(" + ");
      }
      return extended && said ? F(D("Text.Hit"), { damage: said }) : said;
    },
    award: inner => inner.replace(/(\d)([a-z]+)/gi, "$1 $2"),
    item(inner) {
      const { named, loose } = parse(inner);
      const [id, one = ""] = loose.join(" ").replace(/^"|"$/g, "").replace(/^\.(?:Item\.)?/, "").split(".Activity.");
      const found = id ? item?.actor?.items?.get?.(id) ?? item?.actor?.items?.getName?.(id) ?? null : item;
      const name = found?.name ?? (/^[\w-]+(?:\.[\w-]+)+$/.test(id) ? resolveNow(id)?.name ?? (pageText(id), nameOf(id)) : id);
      if (one) return activitiesOf(found).find(entry => (entry.id ?? entry._id) === one)?.name ?? name;
      const activity = named.activity ? activitiesOf(found).find(entry => (entry.id ?? entry._id) === named.activity || entry.name === named.activity)?.name ?? "" : "";
      return activity && activity !== name ? F("EDITOR.DND5E.Inline.ItemActivity", { item: name, activity }) : name;
    }
  };
  Object.assign(say, { skill: say.check, tool: say.check, healing: say.damage, concentration: say.save });
  const lookup = inner => {
    const { named, loose } = parse(inner);
    const path = loose.find(entry => entry.startsWith("@"));
    const found = path ? value(path, named.activity ? pick(named.activity) : null) : "";
    return (STYLES[loose.find(entry => STYLES[entry])] ?? (entry => entry))(found);
  };
  const compute = inner => {
    const formula = filled(inner);
    if (!/^[\d+\-*/().\s]*(?:(?:ceil|floor|round|max|min|abs)[\d+\-*/().,\s]*)*$/.test(formula)) return /@/.test(formula) ? "" : formula;
    try { return String(globalThis.Roll?.safeEval?.(formula) ?? formula); } catch { return formula; }
  };
  // a label can hold a lookup of its own: "{Level [[lookup @item.level]] darts}"
  const once = source => source
    .replace(/\[\[\/(\w+)\s*([^\]]*)\]\](?:\{([^}]*)\})?/g, (match, kind, inner, label) => label ?? (say[kind.toLowerCase()] ? say[kind.toLowerCase()](inner) : filled(inner.replace(/#.*$/, "")).trim()))
    .replace(/\[\[(?!\/)([^\]]*)\]\](?:\{([^}]*)\})?/g, (match, inner, label) => (/^\s*lookup\b/i.test(inner) ? lookup(inner.replace(/^\s*lookup\s*/i, "")) || label || "" : [label, compute(inner)].filter(Boolean).join(": ")));
  // closing brackets the source mistyped: "[[lookup @name]}", "&Reference[Prone}", "[[/save con]] format=long]]"
  const source = String(text ?? "").replace(/\[\[(lookup[^\]]*)\]\}/gi, "[[$1]]").replace(/(&(?:amp;)?Reference\[[^\]}]*)\}/gi, "$1]").replace(/(\[\[\/[^\]]*)\]\](\s+[a-z]+=\w+\]\])/gi, "$1$2");
  return once(source.replace(/\[\[(lookup[^\]]*)\]\](?=[^{}[\]]*\})/gi, (match, inner) => lookup(inner.replace(/^lookup\s*/i, ""))))
    .replace(/&(?:amp;)?Reference\[([^\]]*)\](?:\{([^}]*)\})?/gi, (match, inner, label) => label ?? ruleName(inner))
    .replace(/@\w+\[[^\]]*\]\{([^}]*)\}/g, "$1")
    .replace(/@UUID\[([^\]\s]+)[^\]]*\]/g, (match, uuid) => resolveNow(uuid)?.name ?? (pageText(uuid), nameOf(uuid)))
    .replace(/@\w+\[([^\]]*)\]/g, (match, inner) => (/^[\w-]+(?:\.[\w-]+)+/.test(inner) ? "" : inner));
}

/** One line of it, for a row: no tags, the numbers filled in. */
export const readableLine = (html, item = null) => readable(withEmbeds(html).replace(/<\/(?:p|li|h\d|div|tr|td|th)>/gi, " ").replace(/<[^>]*>/g, ""), item)
  .replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/&(?:rsquo|lsquo|#39);/g, "'").replace(/&quot;/g, "\"").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").replace(/\s+([.,;:])/g, "$1").replace(/([.:])\.+(?=\s|$)/g, "$1").trim();
