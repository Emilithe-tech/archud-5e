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

const isType = key => key in (config().damageTypes ?? {}) || key in (config().healingTypes ?? {});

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
  const parse = inner => {
    const parts = words(inner);
    const named = Object.fromEntries(parts.filter(part => part.includes("=")).map(part => [part.slice(0, part.indexOf("=")).toLowerCase(), part.slice(part.indexOf("=") + 1).replace(/^"|"$/g, "")]));
    return { named, loose: parts.filter(part => !part.includes("=")) };
  };
  const damageOf = (formula, types, average) => {
    const mean = average ? averageOf(formula) : null;
    const label = String(types ?? "").split(/[|/]/).filter(Boolean).map(damageLabel).join("/");
    return [mean === null || String(mean) === String(formula) ? formula : `${mean} (${formula})`, label].filter(Boolean).join(" ");
  };
  const say = {
    save(inner) {
      const { named, loose } = parse(inner);
      const activity = pick(named.activity, entry => Boolean(entry.save) || kindOf(entry) === "save");
      const about = named.ability ?? loose.filter(entry => entry in (config().abilities ?? {})).join("|");
      const abilities = about ? about.split(/[|/]/) : list(activity?.save?.ability);
      const dc = filled(named.dc ?? loose.find(entry => /^\d+$/.test(entry)) ?? "") || activity?.save?.dc?.value;
      return [dc ? `DC ${dc}` : "", abilities.map(abilityLabel).join("/"), named.format === "long" || loose.includes("long") ? L(D("SavingThrow")) : ""].filter(Boolean).join(" ");
    },
    check(inner) {
      const { named, loose } = parse(inner);
      const activity = named.activity || !words(inner).length ? pick(named.activity, "check") : null;
      const dc = filled(named.dc ?? loose.find(entry => /^\d+$/.test(entry)) ?? "") || activity?.check?.dc?.value;
      const about = String(named.skill ?? named.tool ?? named.ability ?? loose.filter(entry => !/^\d+$/.test(entry)).join("|") ?? "") || list(activity?.check?.associated).join("|") || String(activity?.check?.ability ?? "");
      return [dc ? `DC ${dc}` : "", about.split(/[|/]/).filter(Boolean).map(key => configLabel("skills", key) || abilityLabel(key) || titleCase(key)).join("/")].filter(Boolean).join(" ");
    },
    attack(inner) {
      const { named, loose } = parse(inner);
      const activity = pick(named.activity, "attack");
      const hit = loose.find(entry => /^[+-]?\d+$/.test(entry)) ?? activity?.labels?.toHit ?? "";
      if (!loose.includes("extended") && named.format !== "extended") return hit;
      const reach = String(activity?.labels?.range ?? item?.labels?.range ?? "");
      return `${F(D("Text.Attack"), { kind: L(D(String(activity?.actionType ?? "").startsWith("r") ? "Text.Ranged" : "Text.Melee")), bonus: hit })}${reach ? `, ${reach}` : ""}`;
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
        said = list(activity?.labels?.damage).map(part => damageOf(String(part.formula ?? "").replace(/\s*([+-])\s*/g, " $1 ").trim(), part.damageType, average)).filter(Boolean).join(" + ");
      }
      return extended && said ? F(D("Text.Hit"), { damage: said }) : said;
    },
    award: inner => inner.replace(/(\d)([a-z]+)/gi, "$1 $2"),
    item: inner => { const id = String(inner).trim(); return item?.actor?.items?.get?.(id.replace(/^\./, ""))?.name ?? id.replace(/^\./, ""); }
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
    .replace(/\[\[(?!\/)([^\]]*)\]\](?:\{([^}]*)\})?/g, (match, inner, label) => (/^\s*lookup\b/i.test(inner) ? lookup(inner.replace(/^\s*lookup\s*/i, "")) || label || "" : label ?? compute(inner)));
  return once(String(text ?? "").replace(/\[\[(lookup[^\]]*)\]\](?=[^{}[\]]*\})/gi, (match, inner) => lookup(inner.replace(/^lookup\s*/i, ""))))
    .replace(/&(?:amp;)?Reference\[([^\]]*)\](?:\{([^}]*)\})?/gi, (match, inner, label) => label ?? titleCase(words(inner)[0]?.replace(/^\w+=/, "").replace(/^"|"$/g, "") ?? ""))
    .replace(/@\w+\[[^\]]*\]\{([^}]*)\}/g, "$1")
    .replace(/@UUID\[[^\]]*?([^.\]]+)\]/g, match => globalThis.fromUuidSync?.(match.slice(6, -1), { strict: false })?.name ?? "")
    .replace(/@\w+\[([^\]]*)\]/g, "$1");
}

/** One line of it, for a row: no tags, the numbers filled in. */
export const readableLine = (html, item = null) => readable(String(html ?? "").replace(/<\/(?:p|li|h\d|div|tr|td|th)>/gi, " ").replace(/<[^>]*>/g, ""), item)
  .replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/&(?:rsquo|lsquo|#39);/g, "'").replace(/&quot;/g, "\"").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").replace(/\s+([.,;:])/g, "$1").replace(/([.:])\.+(?=\s|$)/g, "$1").trim();
