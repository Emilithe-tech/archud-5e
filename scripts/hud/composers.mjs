/**
 * What the middle column shows while something is open: an attack, a spell, a feature or an item, one of the actions
 * anyone can take, and the lists (this turn, the plan, what is readied, conditions, Intel, the party). Every one has the
 * same frame: the header (back, name, key numbers), the picture, the choices, and a footer whose main button is the next
 * step. The composer only gathers choices; dnd5e rolls and posts its own cards.
 */
import { INTEL_FACTS, IWR_KEYS, LIE_CONDITIONS, LIE_DAMAGE_TYPES, MODULE_ID, SAVE_KEYS, number, setting } from "./constants.mjs";
import { resolveSteps } from "./macro.mjs";
import { chosenCastOption, evaluateActionAvailability, resolvedCost, spellWarning } from "./availability.mjs";
import { hudKindOf } from "./catalog.mjs";
import { severalAttacks } from "./features.mjs";
import { pageText, readable, withEmbeds } from "./rules-text.mjs";
import { attackWays, creditsOpen, openAttacks, turnProfile } from "./economy.mjs";
import { amountsOf, chosenAmount } from "./stock.mjs";
import { activityAt, attackMode, attackModes, chosenEffects, defaultStatistic, findActivity, findStrike, mainModes, statisticOptions, studyDC, unarmedDC } from "./execution.mjs";
import { HOLD_TRIGGERS, canReady } from "./held.mjs";
import { APPLY_KINDS, canApplyTo } from "./damage-relay.mjs";
import {
  abilityLabel, abilityModifier, abilityShort, activeConditions, allConditions, armorClass, concentrates, concentration, conditionReference, config, configLabel, creatureTypeLabel,
  crText, damageIcon, damageLabel, defenses, effectItem, gridUnits, hitPoints, kindOf, list, resolved, sameSide, saveModifier, spellcasting, visibleName
} from "./dnd5e.mjs";
import { creatureKey, factText, factValue, falseHitPoints, iwrSlug, knownFacts, knownLies, partyKey, sameFact } from "./target-intel.mjs";
import { actorArt, actorToken, costOf, strikeBonus, tokenDistance } from "./projection.mjs";
import { CHANGE_COSTS, CHANGE_KINDS } from "./custom-actions.mjs";
import { classLine, partyCards } from "./party.mjs";
import { rulePage, standardAction } from "./standard.mjs";
import { activityHeals, areaOf, attackLabel, damageForTarget, damageText, heroRerollable, mustRollDamage, regionTokens, rollsDamage, saveLabel, saveMultiplier, saveOf, wantedDamage } from "./outcomes.mjs";

const L = key => globalThis.game?.i18n?.localize?.(key) ?? key;
const F = (key, data) => globalThis.game?.i18n?.format?.(key, data) ?? key;
const P = key => `ARCHUD.ActionHud.DnD.${key}`;
const D = key => `ARCHUD.ActionHud.DnD.${key}`;
const signed = value => (number(value) > 0 ? `+${number(value)}` : number(value) < 0 ? `−${-number(value)}` : "+0");
const ownImage = img => img && !/^icons\/svg\/|\.svg$/i.test(String(img)) ? img : "";
const titleCase = value => String(value ?? "").replace(/(^|[-\s])\w/g, match => match.toUpperCase()).replace(/-/g, " ");

/* ---------- rules text ---------- */

const localized = html => String(html ?? "").replace(/@Localize\[([^\]]+)\]/g, (match, key) => globalThis.game?.i18n?.localize?.(key.trim()) ?? "");

/**
 * An item's text for the Rules view: every paragraph with its bold lead apart, tables a line per row. Plain text only, so
 * nothing from the item is rendered as HTML.
 */
export function rulesBlocks(html, item = null) {
  const source = withEmbeds(localized(html)).replace(/<section[^>]*class="[^"]*secret[^"]*"[^>]*>[\s\S]*?<\/section>/gi, "").trim();
  if (!source) return [];
  const blocks = [];
  const clean = text => readable(String(text ?? ""), item).replace(/\s+/g, " ").replace(/\s+([.,;:])/g, "$1").replace(/([.:])\.+(?=\s|$)/g, "$1");
  const add = (label, text, bullet = false) => {
    const lead = clean(label).trim();
    const body = clean(text).trim();
    if (lead || body) blocks.push({ label: lead, parts: body ? [{ text: body }] : [], bullet });
  };
  let doc = null;
  try { doc = typeof DOMParser === "function" ? new DOMParser().parseFromString(source, "text/html") : null; } catch { doc = null; }
  if (typeof doc?.body?.children?.[Symbol.iterator] !== "function") {
    // No DOM (tests): the same reading with patterns.
    for (const chunk of source.split(/<\/p>|<\/li>|<br\s*\/?>|<hr[^>]*>/i)) {
      const body = chunk.replace(/^\s*<(?:p|li)[^>]*>/i, "");
      const lead = body.match(/^\s*<(strong|b)>([\s\S]*?)<\/\1>/i);
      const rest = lead ? body.slice(lead[0].length) : body;
      add(lead ? lead[2].replace(/<[^>]*>/g, "") : "", rest.replace(/<[^>]*>/g, " "), /<li/i.test(chunk));
    }
    return blocks;
  }
  const paragraph = (element, bullet = false) => {
    const breaks = [...element.childNodes].filter(child => child.nodeName === "BR");
    if (breaks.length) {
      const lines = [doc.createElement("p")];
      for (const child of [...element.childNodes]) {
        if (child.nodeName === "BR") lines.push(doc.createElement("p"));
        else lines.at(-1).append(child);
      }
      return lines.filter(line => line.textContent.trim()).forEach((line, index) => paragraph(line, bullet && !index));
    }
    for (const line of element.querySelectorAll("br")) line.replaceWith(" ");
    const wrap = element.children.length === 1 && /^(em|i)$/i.test(element.children[0].tagName) && element.children[0].textContent.trim() === element.textContent.trim() ? element.children[0] : element;
    const first = [...wrap.childNodes].find(child => child.nodeType === 1 || child.textContent.trim());
    const bold = first?.nodeType === 1 ? (/^(strong|b)$/i.test(first.tagName) ? first : first.children?.length === 1 && /^(strong|b)$/i.test(first.children[0].tagName) && first.textContent.trim() === first.children[0].textContent.trim() ? first : null) : null;
    add(bold?.textContent ?? "", [...wrap.childNodes].filter(child => child !== bold).map(child => child.textContent).join(""), bullet);
  };
  // two columns read as a name and its text; with more, each cell says which column it's from
  const table = element => {
    for (const part of element.querySelectorAll("br, p, li, div")) part.after(" ");
    const rows = [...element.querySelectorAll("tr")].map(row => [...row.children].map(cell => cell.textContent.replace(/\s+/g, " ").trim()));
    const wide = rows.some(cells => cells.length > 2) && rows.length > 1;
    const heads = wide ? rows.shift() : [];
    for (const [name, ...cells] of rows) {
      const said = cells.map((text, index) => (text && text !== "—" ? [heads[index + 1], text].filter(Boolean).join(" ") : "")).filter(Boolean);
      if (name || said.length) add(name, said.join(", "));
    }
  };
  const BLOCKS = "p, ul, ol, li, table, h1, h2, h3, h4, h5, h6, hr, div, section, article, aside, details, summary, blockquote, figure, dl, dt, dd";
  // text that stands between blocks, with no paragraph of its own, is one too
  const walk = (node, bullet = false) => {
    let loose = null;
    const flush = () => { if (loose?.textContent.trim()) { paragraph(loose, bullet); bullet = false; } loose = null; };
    for (const child of [...node.childNodes]) {
      if (child.nodeType !== 1 && child.nodeType !== 3) continue;
      const tag = child.nodeName.toLowerCase();
      if (child.nodeType === 3 || (!child.matches(BLOCKS) && !child.querySelector(BLOCKS))) { (loose ??= doc.createElement("p")).append(child); continue; }
      flush();
      if (tag === "hr") { if (blocks.length) blocks.push({ rule: true }); }
      else if (tag === "table") table(child);
      else if (/^(h\d|summary)$/.test(tag)) { if (child.textContent.trim()) blocks.push({ head: clean(child.textContent).trim() }); }
      else if (child.querySelector(BLOCKS)) walk(child, tag === "li");
      else if (child.textContent.trim()) { paragraph(child, tag === "li" || bullet); bullet = false; }
    }
    flush();
  };
  walk(doc.body);
  if (!blocks.length) add("", doc.body.textContent);
  while (blocks.at(-1)?.rule) blocks.pop();
  return blocks;
}

/** An item's text: what players may read of it while it isn't identified. */
export const itemText = item => {
  const system = item?.system ?? {};
  if (system.identified === false && !globalThis.game?.user?.isGM) return String(system.unidentified?.description ?? "");
  return String(system.description?.value ?? "");
};

/* ---------- shared pieces ---------- */

const ACTION_COST = Object.freeze({ actions: true, count: 1 });
const FREE_COST = Object.freeze({ free: true, count: 0 });
const COSTS = Object.freeze({ action: ACTION_COST, bonus: Object.freeze({ bonus: true, count: 1 }), reaction: Object.freeze({ reaction: true, count: 1 }), free: FREE_COST });
const DONE = () => ({ label: L(P("Done")), icon: "fa-solid fa-check", action: "back", disabled: false, reason: "" });

function pickGroup(id, caption, key, items, selected) {
  return { id, caption, items: items.map(item => ({ ...item, kind: "pick", key, active: String(item.value) === String(selected) })) };
}

/** Everyone you have targeted, by the names your table can see. */
function targetChip(env, { range = null } = {}) {
  if (!env.presentation?.selected) return { id: "target", icon: "fa-solid fa-crosshairs", value: L("ARCHUD.ActionHud.TargetPanel.None"), label: "", tone: "dim" };
  const distance = tokenDistance(actorToken(env.owner ?? env.actor), env.token);
  const { unit } = gridUnits();
  const more = Math.max(0, (env.tokens?.length ?? 1) - 1);
  const reach = range?.long || range?.normal || 0;
  const state = !reach || distance === null ? "" : range.normal && distance <= range.normal ? "in" : distance <= reach ? "long" : "out";
  return {
    id: "target", icon: more ? "fa-solid fa-users-viewfinder" : "fa-solid fa-crosshairs",
    value: more ? `${env.presentation.name} +${more}` : env.presentation.name,
    label: [distance === null ? "" : `${distance} ${unit}`, state === "in" ? L("ARCHUD.ActionHud.TargetPanel.InRange") : state === "long" ? L(D("LongRange")) : state === "out" ? L("ARCHUD.ActionHud.TargetPanel.OutOfRange") : ""].filter(Boolean).join(" · "),
    tone: state === "in" ? "ok" : state === "out" ? "bad" : state === "long" ? "warn" : ""
  };
}

export function costText(action, selections = {}) {
  const cost = resolvedCost(action, selections);
  if (cost.type === "long") return cost.label ?? "";
  return L(D(`Cost.${["action", "bonus", "reaction", "lair"].includes(cost.type) ? cost.type : "free"}`));
}

/** A button's verb and its cost as the turn's own glyph, with a time in words for what takes minutes. */
function verbCost(verb, cost) {
  if (cost?.time) return { label: [verb, cost.text].filter(Boolean).join(" · "), cost: null };
  return { label: verb, cost: cost && (cost.actions || cost.bonus || cost.reaction || cost.free || cost.legendary || cost.lair) ? cost : null };
}

function foot(owner, action, selections, { verb = P("Use"), icon = "fa-solid fa-play", plan = true, primary = {}, economy = null } = {}) {
  const availability = evaluateActionAvailability({ actor: owner, action, selections });
  const cost = costOf(action, selections, { actor: owner, economy });
  return {
    chat: { action: "sendToChat", icon: "fa-solid fa-comment", label: L(P("ToChatTip")) },
    plan: plan && !action.actorUuid,
    hold: !action.actorUuid && number(economy?.actions) > 0 && !action.disabled && canReady(action) ? { label: L(P("Ready")), cost: ACTION_COST } : null,
    primary: { ...verbCost(L(verb), cost), icon, action: "useComposer", disabled: !availability.available, reason: availability.reason, ...primary }
  };
}

/** What dnd5e's roll dialog would have asked: advantage or disadvantage, a situational bonus, and a hidden roll. */
function rollBar(selections = {}, { twice = true } = {}) {
  const toggle = (key, value, label, icon) => ({ key, value, label, icon, active: String(selections[key] ?? "") === String(value) });
  const bonus = Math.trunc(number(selections.bonus));
  return {
    toggles: [
      ...(twice ? [toggle("twice", "keep-higher", L(P("FortuneTip")), "fa-solid fa-angles-up"), toggle("twice", "keep-lower", L(P("MisfortuneTip")), "fa-solid fa-angles-down")] : []),
      toggle("secret", "1", L(P("SecretTip")), "fa-solid fa-eye-slash")
    ],
    bonus: bonus ? signed(bonus) : "±0", bonusOn: Boolean(bonus), bonusTip: L(P("SituationalTip"))
  };
}

const bonusOf = selections => Math.trunc(number(selections?.bonus));
const bonusRow = selections => bonusOf(selections) ? [{ label: L(P("Situational")), value: signed(bonusOf(selections)) }] : [];
const sheetButton = () => ({ action: "openItem", icon: "fa-solid fa-file-lines", label: L(P("Sheet")) });
const artLine = traits => ({ cost: null, traits: [...new Set(traits.filter(Boolean))].slice(0, 6) });
const quickArt = () => [{ id: "quick", label: "ARCHUD.ActionHud.Views.quick", icon: "fa-solid fa-image", active: true }];

/** "1d8+4" plus each further type as its own part, with dnd5e's picture of the damage type. */
function damageTail(parts) {
  const [main, ...rest] = parts.filter(part => part.formula);
  if (!main) return null;
  const tidy = text => String(text).replace(/\s+/g, "").replace(/-/g, "−");
  return {
    formula: tidy(main.formula), type: main.type, img: damageIcon(main.type), word: main.type ? damageLabel(main.type) : main.word ?? "",
    extras: rest.map(part => ({ text: tidy(part.formula), type: part.type, img: damageIcon(part.type), word: part.type ? damageLabel(part.type) : "" }))
  };
}

/* ---------- attacks ---------- */

const tidyFormula = formula => {
  const simplify = globalThis.dnd5e?.dice?.simplifyRollFormula;
  try { return simplify ? simplify(formula, { preserveFlavor: false }) : formula; } catch { return formula; }
};

/** An attack's damage as it would be rolled now: in this mode, with this ammunition, each part with its types. */
export function strikeDamageParts(activity, { mode = "", ammunition = null, isCritical = false } = {}) {
  try {
    const rolls = list(activity?.getDamageConfig?.({ ...(mode ? { attackMode: mode } : {}), ...(ammunition ? { ammunition } : {}), isCritical })?.rolls);
    if (!rolls.length) return damageText(activity);
    return rolls.map((roll, index) => {
      const joined = list(roll.parts).join(" + ");
      const Roll = globalThis.Roll;
      const formula = tidyFormula(Roll?.replaceFormulaData ? Roll.replaceFormulaData(joined, roll.data ?? {}, { missing: "0" }) : joined);
      return { index, formula, type: String(roll.options?.type ?? ""), types: list(roll.options?.types).map(String) };
    });
  } catch (error) {
    console.warn(`${MODULE_ID} | Couldn't read ${activity?.item?.name}'s damage`, error);
    return damageText(activity);
  }
}

/** How far an attack reaches in a mode: normal and long range, or its reach. */
function strikeRange(item, activity, mode) {
  const own = activity?.range ?? {};
  const range = item?.type === "weapon" ? item.system?.range ?? {} : own;
  const thrown = String(mode ?? "").startsWith("thrown");
  const ranged = thrown || (item?.type === "weapon" ? String(item.system?.attackType ?? "") === "ranged" || list(item.system?.properties).includes("amm") : String(activity?.actionType ?? "").startsWith("r"));
  if (ranged && number(range.value)) return { normal: number(range.value), long: number(range.long) };
  if (ranged && number(own.value)) return { normal: number(own.value), long: number(own.long) };
  const reach = number(range.reach) || (item?.type === "weapon" ? 5 + (list(item.system?.properties).includes("rch") ? 5 : 0) : number(own.value) || 5);
  return { normal: reach, long: 0, reach: true };
}

/** The rows the to-hit number is made of: the ability, proficiency, the weapon's bonus and what is left of it. */
function hitRows(owner, item, activity, total) {
  const ability = String(activity?.ability ?? "");
  const mod = ability ? abilityModifier(owner, ability) ?? 0 : 0;
  const prof = number(activity?.actor?.system?.attributes?.prof ?? owner?.system?.attributes?.prof) * (item?.type === "weapon" ? number(item.system?.prof?.multiplier, 1) : 1);
  const value = Number(String(total).replace("−", "-"));
  const rows = [ability ? { label: abilityLabel(ability), value: signed(mod) } : null, prof ? { label: L(D("Proficiency")), value: signed(prof) } : null].filter(Boolean);
  const magic = number(item?.system?.magicAvailable === false ? 0 : item?.system?.magicalBonus);
  if (magic) rows.push({ label: item?.name ?? "", value: signed(magic) });
  const left = Number.isFinite(value) ? value - mod - prof - magic : 0;
  if (left) rows.push({ label: L(D("Other")), value: signed(left) });
  return rows;
}

/** The "As" row: which part of the turn this attack is. */
function waysGroup(economy, all, pick) {
  const spent = way => way.left !== undefined && way.left <= 0 && setting("enforceEconomy", true);
  const ways = all.filter(way => way.id === pick || !spent(way));
  if (!economy || ways.length < 2) return null;
  return pickGroup("as", L(D("As")), "as", ways.map(way => {
    const label = way.id === "part" ? way.name : way.extra ? way.name || L(D("Way.cleave")) : L(D(`Way.${way.id}`));
    const sub = way.id === "part" ? (way.max > 1 ? F(D("Way.Left"), { n: way.max - way.left + 1, max: way.max }) : "")
      : way.id === "action" && way.attacks > 1 ? F(D("Way.Attacks"), { count: way.attacks }) : way.id === "bonus" ? way.name || (way.offhand ? L(D("Way.Light")) : "") : "";
    return { value: way.id, label, sub, glyph: way.id === "part" || way.id === "nick" || way.extra ? FREE_COST : COSTS[way.id],
      locked: spent(way), tooltip: L(D(`Way.Tip.${way.extra ? way.cleave ? "cleave" : "extra" : way.id}`)) };
  }), pick);
}

function strikeComposer(owner, action, state, env) {
  const selections = state.selections ?? {};
  const economy = env.ownerEconomy ?? null;
  const found = findStrike(owner, action);
  if (!found && !action.addsItem) return null;
  const item = found?.item ?? null;
  const amounts = found ? amountsOf(owner, found.activity) : null;
  const amount = chosenAmount(amounts, selections);
  const activity = found ? (amounts ? activityAt(owner, action, { ...selections, amount }) : null) ?? found.activity : null;
  const { ways = [], pick = "" } = action.attack ? attackWays(economy, owner, action, { selections }) : {};
  const way = ways.find(entry => entry.id === pick) ?? null;
  const main = item ? mainModes(item) : [];
  const mode = item?.type === "weapon" ? attackMode(item, activity, selections) : null;
  const rolled = item?.type === "weapon" ? way?.cleave ? "offhand" : attackMode(item, activity, selections, { offhand: Boolean(way?.offhand) }) : null;
  const ammoOptions = list(item?.system?.ammunitionOptions).filter(option => option?.value);
  const lastAmmo = item?.flags?.dnd5e?.last?.[activity?.id]?.ammunition;
  const ammo = ammoOptions.find(option => option.value === selections.ammo) ?? ammoOptions.find(option => option.value === lastAmmo && !option.disabled) ?? ammoOptions.find(option => !option.disabled) ?? null;
  const needsAmmo = Boolean(item && list(item.system?.properties).includes("amm") && (item.system?.ammunition?.type || ammoOptions.length));
  const masteries = list(item?.system?.masteryOptions).filter(option => option?.value);
  const mastery = masteries.find(option => option.value === selections.mastery) ?? masteries[0] ?? null;

  const groups = [];
  const asRow = waysGroup(economy, ways, pick);
  if (asRow) groups.push(asRow);
  if (main.length > 1) groups.push(pickGroup("mode", L(D("Mode")), "mode", main.map(entry => ({ value: entry.value, label: String(entry.label), icon: { oneHanded: "fa-solid fa-hand", twoHanded: "fa-solid fa-hands", thrown: "fa-solid fa-hand-point-up" }[entry.value] ?? "fa-solid fa-hand" })), mode));
  const parts = activity ? strikeDamageParts(activity, { mode: rolled ?? "", ammunition: ammo?.item ?? null }) : [{ index: 0, formula: String(1 + (abilityModifier(owner, "str") ?? 0)), type: "bludgeoning", types: [] }];
  for (const part of parts) if (part.types?.length > 1 && selections[`type${part.index}`]) part.type = selections[`type${part.index}`];
  const tail = damageTail(parts);
  if (tail) groups.push({ id: "damage", caption: L(P("DamageRow")), items: [], tail });
  for (const part of parts.filter(entry => entry.types?.length > 1)) {
    groups.push(pickGroup(`type${part.index}`, L(P("TypeRow")), `type${part.index}`, part.types.map(type => ({ value: type, label: damageLabel(type), img: damageIcon(type), cls: "pt-dt" })), part.type));
  }
  if (masteries.length > 1) groups.push(pickGroup("mastery", L(D("Mastery")), "mastery", masteries.map(option => ({ value: option.value, label: String(option.label), icon: "fa-solid fa-certificate" })), mastery?.value));
  if (needsAmmo) {
    groups.push(ammoOptions.length
      ? pickGroup("ammo", L(P("Ammo")), "ammo", ammoOptions.map(option => ({ value: option.value, label: option.item?.name ?? String(option.label), sub: `×${number(option.item?.system?.quantity)}`, img: ownImage(option.item?.img), icon: "fa-solid fa-ellipsis", locked: Boolean(option.disabled) })), ammo?.value)
      : { id: "ammo", caption: L(P("Ammo")), items: [{ kind: "pick", key: "ammo", value: "", label: L(P("NoAmmo")), icon: "fa-solid fa-ban", locked: true, active: false }] });
  }

  const hit = strikeBonus(owner, action);
  const base = Number(String(hit).replace("−", "-"));
  const total = Number.isFinite(base) ? signed(base + bonusOf(selections)) : hit;
  const range = strikeRange(item, activity, mode);
  const chips = [
    hit ? { id: "hit", value: total, label: L(P("ToHit")), rows: [...hitRows(owner, item, activity, hit), ...bonusRow(selections)] } : null,
    targetChip(env, { range })
  ].filter(Boolean);
  const empty = needsAmmo && !ammo;
  const ready = action.ready !== false && !empty;
  let footer = foot(owner, action, selections, { verb: D("AttackVerb"), icon: "fa-solid fa-hand-fist", economy });
  if (ready) footer.rollBar = rollBar(selections);
  if (item) footer.secondary = sheetButton();
  const warning = spellWarning(economy, { ...action, ownerActor: owner }, selections);
  if (warning && footer.primary && !footer.primary.disabled) footer.primary = { ...footer.primary, warning };
  if (!ready) footer.primary = { ...footer.primary, disabled: true, reason: empty ? L(P("NoAmmo")) : action.disabledReason || L(P("NotWielded")) };
  const out = attackOutcome(owner, state, footer);
  return {
    kind: "weapon", title: action.name, subtitle: "",
    chips, levelRow: state.result ? null : amountRowFor(amounts, amount), groups,
    // what the roll uses when nothing was clicked, so the plan and a macro keep it
    defaults: { ...(mode ? { mode } : {}), ...(ammo ? { ammo: ammo.value } : {}), ...(amounts ? { amount } : {}) },
    art: {
      img: ownImage(action.img), icon: action.unarmed ? "fa-solid fa-hand-fist" : "fa-solid fa-khanda", color: "var(--ah-k-weapon)", big: "", small: ready ? "" : footer.primary.reason,
      loaded: needsAmmo ? { img: ownImage(ammo?.item?.img), text: ammo ? `${ammo.item?.name ?? ""} ${number(ammo.item?.system?.quantity)}` : L(P("Empty")), empty: !ammo } : null,
      artline: artLine([masteries.length === 1 ? String(mastery.label) : "", rangeText(range), ...list(item?.system?.properties).map(key => configLabel("itemProperties", key)), configLabel("weaponTypes", action.category)]),
      nums: null, views: quickArt(), rows: null
    },
    summary: "", rules: strikeRules(owner, item, mastery), out: out.out, foot: out.foot
  };
}

function rangeText(range) {
  const { unit } = gridUnits();
  if (range.reach) return range.normal > 5 ? F(D("Reach"), { value: range.normal, unit }) : "";
  return `${range.normal}${range.long ? `/${range.long}` : ""} ${unit}`;
}

/** An attack's text: the weapon's own, then what its mastery does. */
function strikeRules(owner, item, mastery) {
  const blocks = rulesBlocks(itemText(item), item);
  const page = mastery ? pageText(String(config().weaponMasteries?.[mastery.value]?.reference ?? "")) : "";
  if (page) blocks.push({ head: String(mastery.label) }, ...rulesBlocks(page));
  return blocks;
}

/** After an attack: its result card, and what the footer's main button does next (the damage, then the next attack). */
function attackOutcome(owner, state, footer, { again = footer.primary } = {}) {
  const result = state.result ?? null;
  if (!result) return { out: { kind: "strike" }, foot: footer };
  const out = { kind: "strike", card: strikeOutcomeCard(owner, state) };
  const roll = kind => ({ label: L(P(kind === "critical" ? "Critical" : "Damage")), icon: "fa-solid fa-burst", action: "rollDamage", kind, disabled: false, reason: "" });
  const next = { chat: footer.chat, plan: false, hold: null, secondary: null, rollBar: footer.rollBar, primary: again, alt: null };
  const want = wantedDamage(result);
  if (!result.rolled) {
    if (want === "critical") { next.primary = roll("critical"); next.alt = roll("damage"); }
    else if (want === "damage") { next.primary = roll("damage"); next.alt = roll("critical"); }
    else next.alt = roll("damage");
  }
  if (mustRollDamage(result) && next.primary?.action === "useComposer") next.primary = { ...next.primary, disabled: true, reason: L(P("RollDamageFirst")) };
  if (next.primary?.action === "rollDamage") next.rollBar = null;
  return { out, foot: next };
}

/* ---------- spells, features and items: anything one of dnd5e's activities does ---------- */

const AREA_ICONS = Object.freeze({ sphere: "fa-solid fa-circle", radius: "fa-solid fa-circle-dot", cylinder: "fa-solid fa-database", cone: "fa-solid fa-play", line: "fa-solid fa-grip-lines", wall: "fa-solid fa-grip-lines", cube: "fa-solid fa-square", square: "fa-solid fa-square", circle: "fa-solid fa-circle" });
const TYPE_ICONS = Object.freeze({ attack: "fa-solid fa-hand-fist", cast: "fa-solid fa-wand-magic-sparkles", check: "fa-solid fa-dice-d20", damage: "fa-solid fa-burst", enchant: "fa-solid fa-wand-sparkles", heal: "fa-solid fa-heart", save: "fa-solid fa-shield-heart", summon: "fa-solid fa-dragon", teleport: "fa-solid fa-person-through-window", transform: "fa-solid fa-paw", utility: "fa-solid fa-star" });

/** An activity's range in the scene's units, for the target chip. */
function activityRange(activity) {
  const range = activity?.range ?? {};
  if (range.units === "touch") return { normal: 5, long: 0 };
  if (["self", "any", "spec", "sight", "unlimited", ""].includes(String(range.units ?? ""))) return null;
  const value = number(range.value);
  return value ? { normal: value, long: number(range.long) } : null;
}

const durationText = activity => {
  const label = String(activity?.labels?.duration ?? activity?.item?.labels?.duration ?? "");
  return /^(inst|instantaneous)/i.test(label) ? "" : label;
};

/** What a number of targets is called, by dnd5e's plurals: "creature", "creatures or objects". */
function countedTargets(type, count) {
  const counted = config().individualTargetTypes?.[type]?.counted;
  const key = counted ? `${counted}.${new Intl.PluralRules(globalThis.game?.i18n?.lang || "en").select(count)}` : "";
  const text = key ? L(key) : "";
  return text && text !== key ? text : configLabel("individualTargetTypes", type).toLowerCase();
}

/** Range, area (with Move and Remove once it is placed), targets, duration, and damage or healing as an icon strip. */
function activityStats(activity, { placed = false, damage = [], heals = false } = {}) {
  const tiles = [];
  const range = activity?.range ?? {};
  const rangeLabel = String(range.label ?? activity?.labels?.range ?? activity?.item?.labels?.range ?? "") || (number(range.value) ? `${number(range.value)} ${range.units}` : configLabel("rangeTypes", range.units));
  if (rangeLabel && rangeLabel !== "None") tiles.push({ key: "range", icon: "fa-solid fa-ruler", value: rangeLabel, unit: "", title: L(P("Range")) });
  const area = areaOf(activity);
  if (area) {
    const size = area.type === "line" || area.type === "wall" ? `${area.size}×${area.width || 5}` : String(area.size);
    tiles.push({ key: "area", icon: AREA_ICONS[area.type] ?? "fa-solid fa-circle-dot", value: `${area.count > 1 ? `${area.count} × ` : ""}${size} ${area.units}`, unit: (configLabel("areaTargetTypes", area.type) || area.type).toLowerCase(), title: L(P("Area")), placed });
  } else {
    const affects = activity?.target?.affects ?? {};
    const count = number(affects.count);
    const word = affects.type && affects.type !== "self" ? configLabel("individualTargetTypes", affects.type) : "";
    if (word && (count || affects.type === "ally" || affects.type === "enemy" || affects.special)) tiles.push({ key: "targets", icon: "fa-solid fa-crosshairs", value: count ? `${count} ${countedTargets(affects.type, count)}` : word.toLowerCase(), unit: "", title: L(P("Stat.Targets")) });
  }
  const lasts = durationText(activity);
  if (lasts) tiles.push({ key: "duration", icon: "fa-regular fa-clock", value: lasts, unit: "", title: L(D("Duration")) });
  if (damage.length) {
    const tail = damageTail(damage);
    if (tail) tiles.push({ key: "damage", icon: heals ? "fa-solid fa-heart" : "fa-solid fa-burst", img: tail.img, value: tail.formula, unit: [tail.word.toLowerCase(), ...tail.extras.map(extra => `+ ${extra.text} ${extra.word.toLowerCase()}`)].filter(Boolean).join(" "), title: L(P(heals ? "Healing" : "Damage")) });
  }
  return tiles.length ? tiles : null;
}

/** What is left of a pool as dots, when there are few enough to count. */
const pipsOf = pool => pool && pool.max <= 6 ? Array.from({ length: pool.max }, (_, index) => ({ on: index < pool.value })) : null;

/** How much goes into one use of a feature: Lay on Hands' points, a ring's charges, the slot Font of Magic takes. */
function amountRowFor(amounts, amount) {
  if (!amounts) return null;
  const picked = amounts.options?.find(option => option.amount === amount) ?? null;
  const pool = picked?.slot ?? amounts.pool;
  return {
    amount: true, caption: L(amounts.level ? "ARCHUD.ActionHud.Spell.Level" : D("Amount")),
    levels: amounts.options?.map(option => ({ value: option.amount, label: option.label, active: option === picked, disabled: !option.usable, mark: "", tip: "" })) ?? null,
    number: amounts.options ? null : { value: amount, max: amounts.max },
    mana: pool?.max ? `${pool.value}/${pool.max}` : "", unit: L(D(picked?.slot ? "SlotsLeft" : "Left")), pips: pipsOf(pool)
  };
}

/** The slots a spell can be cast with, lowest first: one button a level, Pact Magic's marked. A wand's charges the same way. */
function levelRowFor(action, option) {
  const options = action.castOptions ?? [];
  if (action.isCantrip || !option || !(option.slot && options.some(entry => entry.slot)) && !(option.key && options.length > 1)) return null;
  return {
    caption: L("ARCHUD.ActionHud.Spell.Level"),
    levels: options.map(entry => ({ value: entry.index, label: entry.level, active: entry.index === option?.index, disabled: !entry.usable, mark: entry.pact ? String(entry.name).charAt(0).toUpperCase() : "", tip: F(D(entry.pact ? "OtherSlots" : "Slots"), { name: entry.name, level: entry.level, value: entry.uses?.value ?? 0, max: entry.uses?.max ?? 0 }) })),
    cost: null, mana: option?.uses ? `${option.uses.value}/${option.uses.max}` : "", unit: L(D(option.slot || option.slots ? "SlotsLeft" : "Left")),
    pips: pipsOf(option?.uses)
  };
}

/** A save's name with its ability picked for each creature ("Strength or Dexterity"). */
const saveWords = save => save.abilities.map(abilityLabel).join(` ${L(D("Or"))} `);

/** The targets in the order they were targeted: env.tokens starts with the one picked for the target column. */
function targetsInOrder(env) {
  const tokens = env.tokens ?? [];
  const order = env.targetOrder ?? [];
  return order.length ? [...tokens].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)) : tokens;
}

/**
 * Who a use without an area affects. Healing that only works on its user goes to them, whoever is targeted. Other healing
 * with a range of Self (a potion, Lay on Hands) goes to the targeted allies, else to its user, and any healing with no
 * target goes to its user too.
 */
export function useTargets(owner, activity, tokens) {
  if (!activityHeals(activity) || areaOf(activity)) return tokens;
  const self = actorToken(owner);
  if (!self) return tokens;
  if (activity.target?.affects?.type === "self") return [self];
  if (activity.range?.units !== "self") return tokens.length ? tokens : [self];
  const allies = tokens.filter(token => sameSide(owner, token.actor, self, token));
  return allies.length ? allies : [self];
}

/** From this many targets they are listed as rows; three cards are what fits beside the details. */
const ROWS_FROM = 4;

function activityComposer(owner, action, state, env) {
  const selections = state.selections ?? {};
  const economy = env.ownerEconomy ?? null;
  const found = findActivity(owner, action, selections);
  if (!found) return null;
  const { item } = found;
  const spell = action.kind === "spell";
  const option = spell ? chosenCastOption(action, selections) : null;
  const amounts = spell ? null : amountsOf(owner, found.activity);
  const amount = chosenAmount(amounts, selections);
  const choice = action.choices?.find?.(entry => entry?.id && entry.id === found.activity.id) ?? null;
  const area = state.area ?? {};
  const activity = activityAt(owner, action, amounts && !area.cast ? { ...selections, amount } : selections) ?? resolved(found.activity);
  const shape = areaOf(activity);
  const placed = Boolean(area.regions?.length && area.regions.some(id => globalThis.canvas?.scene?.regions?.get?.(id)));
  const placeable = Boolean(shape) && number(activity.target?.template?.size) > 0 && !(kindOf(activity) === "utility" && !rollsDamage(activity) && !globalThis.dnd5e?.canvas?.TemplatePlacement);
  const tokens = shape && placed ? regionTokens(area.regions) : useTargets(owner, activity, targetsInOrder(env));
  const save = saveOf(activity);
  const heals = activityHeals(activity);
  const self = actorToken(owner);
  const healsSelf = heals && !shape && Boolean(self) && tokens.length === 1 && tokens[0] === self;
  const damage = damageText(activity);
  const deals = rollsDamage(activity) && kindOf(activity) !== "attack";
  const attack = kindOf(activity) === "attack";

  const groups = [];
  if (action.choices?.length > 1) groups.push(pickGroup("activity", "", "activity", action.choices.filter(entry => entry?.id).map(entry => ({ value: entry.id, label: entry.name, icon: TYPE_ICONS[entry.type] ?? "fa-solid fa-star", top: entry.slot === false && !entry.cost ? FREE_COST : costGlyph(entry.cost), cls: "pt-var" })), found.activity.id));
  const oneOf = action.effects?.oneOf ?? [];
  if (oneOf.length > 1) groups.push(pickGroup("take", "", "take", oneOf.map(kind => ({ value: kind, label: L(`ARCHUD.ActionHud.Standard.${kind}`), img: standardAction(kind)?.img ?? "", icon: standardAction(kind)?.icon ?? "fa-solid fa-star", cls: "pt-svg" })), oneOf.includes(selections.take) ? selections.take : oneOf[0]));
  if (attack) {
    const parts = strikeDamageParts(activity);
    for (const part of parts) if (part.types?.length > 1 && selections[`type${part.index}`]) part.type = selections[`type${part.index}`];
    for (const part of parts.filter(entry => entry.types?.length > 1)) groups.push(pickGroup(`type${part.index}`, L(P("TypeRow")), `type${part.index}`, part.types.map(type => ({ value: type, label: damageLabel(type), img: damageIcon(type), cls: "pt-dt" })), part.type));
  }

  const effects = chosenEffects(action, selections);
  const casting = spell ? spellcasting(owner) : null;
  const hit = attack ? String(activity.labels?.toHit ?? "").replace(/\s+/g, "").replace(/^-/, "−") : "";
  const holds = action.concentration || concentrates(activity) ? concentration(owner)[0] ?? null : null;
  const chips = [
    hit ? { id: "hit", value: Number.isFinite(Number(hit)) ? signed(Number(hit) + bonusOf(selections)) : hit, label: L(P(spell ? "SpellAttack" : "ToHit")), rows: [...hitRows(owner, item, activity, hit), ...bonusRow(selections)] } : null,
    save ? { id: "dc", icon: "fa-solid fa-shield-halved", value: F(P("DC"), { dc: save.dc }), label: save.abilities.map(abilityShort).join("/"), tone: "" } : null,
    // a version of the spell with uses of its own, picked instead of a slot
    spell && option && !option.slot && !option.key && option.uses ? { id: "freq", icon: "fa-solid fa-hourglass-half", value: F(P("Uses"), option.uses), label: "", tone: option.uses.value ? "ok" : "bad" } : null,
    action.frequency?.max && !(amounts?.pool && !area.cast) ? { id: "freq", icon: action.frequency.recharge ? "fa-solid fa-rotate" : "fa-solid fa-hourglass-half", value: action.frequency.recharge && action.frequency.max === 1 ? action.frequency.recharge : F(P("Uses"), { value: action.frequency.value, max: action.frequency.max }), label: action.frequency.recharge && action.frequency.max === 1 ? L(D(action.frequency.value ? "Ready" : "Recharge")) : "", tone: action.frequency.value ? "ok" : "bad" } : null,
    action.kind === "consumable" && action.quantity > 1 ? { id: "qty", icon: "fa-solid fa-boxes-stacked", value: F(P("Quantity"), { count: action.quantity }), label: "", tone: "" } : null,
    holds && !area.cast ? { id: "conc", icon: "fa-solid fa-link-slash", value: holds.name, label: L(D("Ends")), tone: "bad" } : null,
    action.cost?.when ? { id: "when", icon: "fa-regular fa-clock", value: action.cost.when, label: "", tone: "" } : null,
    healsSelf ? { id: "target", icon: "fa-solid fa-user", value: self.document?.name ?? owner.name, label: "", tone: "" } : targetChip(env, { range: activityRange(activity) })
  ].filter(Boolean);

  let footer = foot(owner, action, selections, { verb: spell ? P("Cast") : P("Use"), icon: spell ? "fa-solid fa-wand-magic-sparkles" : "fa-solid fa-play", economy });
  footer.secondary = sheetButton();
  if (attack || effects.hide) footer.rollBar = rollBar(selections);
  const warning = spellWarning(economy, action, selections);
  if (warning && footer.primary && !footer.primary.disabled) footer.primary = { ...footer.primary, warning };

  // Everyone it affects: their saves, and what each takes once the damage is rolled.
  const saves = save && area.cast ? { ...(env.areaSaves ?? {}), ...(area.saves ?? {}) } : {};
  const focusId = env.focusTokenId ?? null;
  const cards = tokens.length > 1 && !attack ? tokens.map((token, index) => {
    const degree = saves[token.id] ?? null;
    const amount = area.damage?.roll ? damageForTarget(token, area.damage.roll, save ? degree ?? "f" : "f", { onSave: save?.onSave ?? "", heals }) : null;
    const ally = sameSide(owner, token.actor, actorToken(owner), token);
    const focused = focusId ? token.id === focusId : index === 0;
    return {
      id: token.id, name: visibleName(token, token.document?.name ?? token.name ?? token.actor?.name ?? ""), img: token.document?.texture?.src ?? token.actor?.img ?? "",
      ally, focused, cls: `pt-sq${ally ? " ally" : ""}${focused ? " on" : ""}`,
      hasDeg: Boolean(area.cast && save), degCls: `pt-deg ${degree ?? "none"}`, degLabel: saveLabel(degree),
      amount: amount === null || amount === undefined ? "" : String(amount),
      apply: amount === null || amount === undefined ? null : applyButton(token.id, heals ? -1 : save ? saveMultiplier(degree ?? "f", save.onSave) : 1, area.applied, heals)
    };
  }) : [];
  const resolving = Boolean(area.cast && (save || deals));
  if (area.cast && !attack) {
    const rollIt = { label: L(P(heals ? "Healing" : "Damage")), icon: heals ? "fa-solid fa-heart" : "fa-solid fa-burst", action: "rollSpellDamage", disabled: false, reason: "" };
    footer = { chat: footer.chat, plan: false, hold: null, secondary: null, primary: deals && !area.damage ? rollIt : DONE() };
  } else if (placeable && !placed && !attack && !footer.primary?.disabled) {
    footer = { ...footer, primary: { label: L(P("PlaceArea")), icon: "fa-solid fa-bullseye", action: "placeArea", disabled: false, reason: "" }, alt: { ...footer.primary, icon: "" } };
  }
  let out = activityOut({ cards, tokens, area, saves, save, heals, resolving });
  if (attack && state.result) {
    // a spell's next ray is part of casting it
    const rays = !action.attack;
    const again = rays ? severalAttacks(item) && { label: L(D("NextAttack")), icon: "fa-solid fa-hand-fist", action: "nextAttack", disabled: false, reason: "" } : footer.primary;
    const after = attackOutcome(owner, state, footer, { again: DONE() });
    out = after.out;
    footer = after.foot;
    if (footer.primary?.action === "back" && again && (rays || !footer.alt)) footer.alt = again;
    footer.rollBar = footer.alt?.action === "nextAttack" ? rollBar(selections) : null;
  }
  // Something it rolled besides (Hide from Cunning Action, a formula).
  if (state.check && !out?.card) {
    out = { kind: "check", card: checkOutcomeCard(owner, state.check) };
    footer = { chat: footer.chat, plan: false, hold: null, secondary: null, primary: DONE() };
  }
  const school = spell ? configLabel("spellSchools", item.system?.school) : "";
  const kind = hudKindOf(action);
  return {
    kind: spell ? "spell" : "action", title: action.name, subtitle: "",
    chips, levelRow: spell ? levelRowFor(action, option) : area.cast ? null : amountRowFor(amounts, amount), groups,
    art: {
      img: ownImage(action.img), icon: spell ? "fa-solid fa-wand-magic-sparkles" : kind === "consumable" ? "fa-solid fa-flask" : "fa-solid fa-medal", color: `var(--ah-k-${kind})`, big: "", small: "",
      artline: artLine(spell
        ? [action.isCantrip ? L(P("Cantrip")) : F(P("Rank"), { rank: option?.level ?? action.rank }), school, action.concentration ? L(D("Concentration")) : "", action.ritual ? L(D("Ritual")) : "", String(item.labels?.components?.vsm ?? ""), action.source]
        : [action.source, configLabel("featureTypes", action.category), action.concentration ? L(D("Concentration")) : "", action.gear ? configLabel("itemRarity", item.system?.rarity) : ""]),
      nums: null, views: quickArt(), rows: null
    },
    stats: activityStats(activity, { placed, damage, heals }),
    note: action.condition || "",
    rules: rulesBlocks(itemText(item), item), out,
    defaults: { ...(option && Number.isInteger(option.index) && spell && (option.slot || option.key) ? { castOption: option.index } : {}), ...(amounts ? { amount } : {}), ...(choice ? { activity: choice.id } : {}), ...(oneOf.length ? { take: oneOf.includes(selections.take) ? selections.take : oneOf[0] } : {}) },
    summary: "", foot: footer
  };
}

const costGlyph = cost => (cost?.type === "legendary" ? { legendary: true, count: number(cost.actions, 1) } : cost?.type === "long" ? { time: true, text: cost.label ?? "" } : COSTS[cost?.type] ?? FREE_COST);

/**
 * The outcome column: a card for each of two or three targets, a row for each of more. Once it has been used and there
 * are saves or damage to resolve, the rows take the whole space beside its picture, in two columns.
 */
function activityOut({ cards, tokens, area, saves, save, heals, resolving = false }) {
  if (cards.length >= ROWS_FROM) return { kind: "spell", cards, many: { wide: resolving, perColumn: Math.ceil(cards.length / 2) } };
  if (cards.length) return { kind: "spell", cards };
  const one = tokens.length === 1 ? tokens[0] : null;
  if (one && area.cast && save && !heals) {
    const degree = saves[one.id] ?? null;
    const amount = area.damage?.roll ? damageForTarget(one, area.damage.roll, degree ?? "f", { onSave: save.onSave }) : null;
    return { kind: "spell", card: {
      cls: `pt-ocard spell ${degree ?? "none"}`, degLabel: degree ? saveLabel(degree) : F(P("RollSave"), { save: saveWords(save) }),
      saveBtn: { id: one.id, degree: degree ?? "" }, total: "",
      damage: area.damage ? { total: String(amount ?? area.damage.total), split: area.damage.split, icon: "fa-solid fa-burst", detail: area.damage.detail ?? null,
        applies: applyButtons(one.id, { suggest: saveMultiplier(degree ?? "f", save.onSave), applied: area.applied }) } : null
    } };
  }
  if (!area.damage) return null;
  return { kind: "spell", card: {
    cls: `pt-ocard spell ${heals ? "heal" : "dmg"}`, noHead: true,
    damage: { total: String(area.damage.total), split: heals ? L(P("Healing")) : area.damage.split, icon: heals ? "fa-solid fa-heart" : "fa-solid fa-burst", detail: area.damage.detail ?? null,
      applies: one ? applyButtons(one.id, { suggest: heals ? -1 : 1, applied: area.applied, heals }) : null }
  } };
}

/**
 * The damage buttons under a result card: Damage, Half and Double, the one that matches the result (half on a save) the
 * solid one. Healing: Heal. A player gets them too: their own creature they change themselves, any other the GM's window
 * applies for them (damage-relay.mjs).
 */
function applyButtons(tokenId, { suggest = 1, applied = {}, heals = false } = {}) {
  if (!canApplyTo(tokenId)) return null;
  const done = applied?.[tokenId] ?? null;
  if (heals) return [{ kind: "heal", action: "applyDamage", tokenId, multiplier: -1, suggested: true, done: Boolean(done), label: L(D("Apply.heal")), tooltip: L(P("ApplyHealing")), icon: done ? "fa-solid fa-check" : "fa-solid fa-heart-circle-plus" }];
  return APPLY_KINDS.map(entry => {
    const used = done === entry.kind || (done === true && entry.multiplier === suggest);
    return { kind: entry.kind, action: "applyDamage", tokenId, multiplier: entry.multiplier, suggested: entry.multiplier === suggest, done: used,
      label: L(entry.label), tooltip: L(entry.tip), icon: used ? "fa-solid fa-check" : entry.icon ?? "", img: used ? "" : entry.img ?? "" };
  });
}

/** A target card's corner Apply (several targets): the same rule as the buttons above. */
function applyButton(tokenId, multiplier, applied = {}, heals = false) {
  if (!canApplyTo(tokenId) || (!heals && multiplier === 0)) return null;
  const done = Boolean(applied?.[tokenId]);
  return { tokenId, multiplier, done, icon: done ? "fa-solid fa-check" : heals ? "fa-solid fa-heart-circle-plus" : "fa-solid fa-heart-crack",
    label: L(P(done ? "Applied" : heals ? "ApplyHealing" : "ApplyDamage")) };
}

/** The result card's Heroic Inspiration button, while the character has it. */
function heroButton(messageId, actor) {
  return heroRerollable(messageId, actor) ? { label: L(D("InspirationReroll")) } : null;
}

/* ---------- the actions anyone can take ---------- */

function standardComposer(owner, action, state, env) {
  const selections = state.selections ?? {};
  const economy = env.ownerEconomy ?? null;
  const entry = standardAction(action.actionSlug);
  if (!entry) return null;
  const groups = [];
  const { ways = [], pick = "" } = entry.attack ? attackWays(economy, owner, action, { selections }) : {};
  const asRow = entry.attack ? waysGroup(economy, ways, pick) : null;
  if (asRow) groups.push(asRow);
  const statistics = statisticOptions(owner, action, env.token?.actor ?? null);
  const chosen = statistics.find(option => option.slug === selections.statistic) ?? defaultStatistic(statistics);
  if (statistics.length > 1) groups.push(pickGroup("statistic", L(P("Skill")), "statistic", statistics.map(option => ({ value: option.slug, label: signed(option.mod), icon: option.suggested ? "fa-solid fa-star" : "fa-solid fa-dice-d20", sub: option.label, tooltip: option.suggested ? L(P("Suggested")) : "" })), chosen?.slug));
  if (action.choices?.length > 1) groups.push(pickGroup("choice", "", "choice", action.choices.map(id => ({ value: id, label: L(`ARCHUD.ActionHud.Standard.Choice.${id}`), icon: id === "prone" ? "fa-solid fa-person-falling" : "fa-solid fa-arrow-right-long", cls: "pt-var" })), selections.choice || action.choices[0]));
  const grab = Boolean(entry.save || entry.contest);
  const target = env.token ?? null;
  const study = action.actionSlug === "study";
  const known = Number(selections.dc) || (study && target?.actor ? studyDC(target.actor) : entry.dc) || null;
  // a creature's Study DC says its Challenge Rating, so only the GM sees it
  const dc = entry.save ? unarmedDC(owner) : known && (!study || globalThis.game?.user?.isGM) ? known : null;
  const contest = entry.contest ? owner?.system?.skills?.[entry.contest.roll] : null;
  const mod = contest ? number(contest.total) : chosen?.mod ?? null;
  let footer = foot(owner, action, { ...selections, statistic: chosen?.slug }, { economy });
  if (statistics.length || contest) footer.rollBar = rollBar(selections);
  if (study && !target) footer.primary = { ...footer.primary, disabled: true, reason: L("ARCHUD.ActionHud.Shortcuts.NoScan") };
  if (grab && !target && !footer.primary.disabled) footer.primary = { ...footer.primary, warning: L("ARCHUD.ActionHud.TargetPanel.None") };
  const area = state.area ?? {};
  let out = null;
  if (state.check) {
    out = { kind: "check", card: checkOutcomeCard(owner, state.check, { quiet: action.actionSlug === "study" && !globalThis.game?.user?.isGM }) };
    footer = { chat: footer.chat, plan: false, hold: null, secondary: null, primary: DONE() };
  } else if (area.cast && entry.save && target) {
    // the creature's save: a failure is grappled, or falls prone
    const degree = { ...(env.areaSaves ?? {}), ...(area.saves ?? {}) }[target.id] ?? null;
    const word = { abilities: entry.save.abilities };
    out = { kind: "spell", card: { cls: `pt-ocard spell ${degree ?? "none"}`, degLabel: degree ? saveLabel(degree) : F(P("RollSave"), { save: saveWords(word) }), saveBtn: { id: target.id, degree: degree ?? "" }, total: "", damage: null } };
    const status = action.actionSlug === "shove" && (selections.choice || "prone") !== "prone" ? "" : entry.applies;
    const has = status && target.actor?.statuses?.has?.(status);
    footer = { chat: footer.chat, plan: false, hold: null, secondary: null,
      primary: degree === "f" && status && !has && canApplyTo(target.id) && target.actor?.isOwner
        ? { label: configLabel("conditionTypes", status) || titleCase(status), icon: "fa-solid fa-plus", action: "applyStatus", kind: status, disabled: false, reason: "" } : DONE() };
  }
  const page = pageText(rulePage(action.ruleKey));
  return {
    kind: "action", title: action.name, subtitle: "",
    chips: [
      mod === null || mod === undefined ? null : { id: "hit", value: signed(number(mod) + bonusOf(selections)), label: contest ? configLabel("skills", entry.contest.roll) : chosen?.label ?? "", rows: [{ label: contest ? configLabel("skills", entry.contest.roll) : chosen?.label ?? "", value: signed(mod) }, ...bonusRow(selections)] },
      dc ? { id: "dc", icon: "fa-solid fa-shield-halved", value: F(P("DC"), { dc }), label: entry.save ? entry.save.abilities.map(abilityShort).join("/") : "", tone: "" } : null,
      grab || study || ["help", "influence"].includes(action.actionSlug) ? targetChip(env, { range: grab ? { normal: 5, long: 0 } : null }) : null
    ].filter(Boolean),
    art: { img: "", glyph: action.img, icon: entry.icon, color: `var(--ah-k-${hudKindOf(action)})`, big: "", small: "", artline: artLine([]), nums: null, views: quickArt(), rows: null },
    groups, summary: "", rules: rulesBlocks(page), out,
    defaults: { ...(chosen && statistics.length > 1 ? { statistic: chosen.slug } : {}), ...(action.choices?.length > 1 ? { choice: selections.choice || action.choices[0] } : {}) },
    foot: footer
  };
}

/* ---------- Intel: defenses of the creature itself or its target, with the GM's reveal switches ---------- */

/** A fact's short name: CR, HP, AC, STR… */
const factLabelOf = id => (SAVE_KEYS.includes(id) ? F(D("SaveShort"), { ability: abilityShort(id) }) : L(P(`Fact.${id}`)));

/**
 * The GM's intel list: a row per fact with its real value, what the party sees (? until known; a false fact's made-up
 * value, marked), the switch that reveals or hides it, and the mask that opens its editor. CR, HP and AC, then the six
 * saves, two or three to a line; vulnerabilities, resistances and immunities take a line each. The editor opens under its fact's line.
 */
export function intelTable(subject, lie = null) {
  const party = partyKey(null);
  const creature = creatureKey(subject);
  const stored = new Set(knownFacts(party, creature));
  const lies = knownLies(party, creature);
  const all = defenses(subject);
  const hp = hitPoints(subject);
  const realText = fact => fact === "hp" ? `${number(hp.value)}/${number(hp.max)}`
    : IWR_KEYS.includes(fact) ? (all[fact] ?? []).map(entry => entry.label).join(", ") || L(P("None")) : factText(fact, factValue(subject, fact));
  const learned = key => (all[key] ?? []).filter(entry => [entry.name, entry.label, entry.type].some(label => label && stored.has(`${key}:${iwrSlug(label)}`)));
  const cell = id => {
    const lying = stored.has(id) && id in lies;
    const part = IWR_KEYS.includes(id) && !stored.has(id) && learned(id).length > 0;
    const state = lying ? "lie" : stored.has(id) ? "on" : part ? "part" : "off";
    const fake = id === "hp" && lying ? falseHitPoints(hp, lies.hp) : null;
    const partyText = lying ? (fake ? `${fake.value}/${fake.max}` : factText(id, lies[id])) : state === "on" ? realText(id) : part ? learned(id).map(entry => entry.label).join(", ") : "?";
    // a list of more than one: each entry revealed or hidden on its own
    const list = IWR_KEYS.includes(id) && (all[id] ?? []).length > 1 ? all[id] : null;
    const entries = list ? list.map(entry => ({ label: entry.label, cls: `${id}${stored.has(id) || learned(id).includes(entry) ? " on" : ""}`, key: `fact:${id}:${iwrSlug(entry.label)}` })) : null;
    return { id, label: factLabelOf(id), real: realText(id), entries, party: partyText, state, lie: lying, key: `fact:${id}`, open: lie?.fact === id };
  };
  const lines = [["level", "str"], ["hp", "dex"], ["ac", "con"], ["int", "wis"], ["cha"], ["vulnerabilities"], ["resistances"], ["immunities"], ["conditions"]].map(ids => {
    const cells = ids.map(cell);
    const open = cells.find(entry => entry.open);
    const side = ids.length === 2 && open === cells[0] ? "left" : "right";
    return { cells, wide: ids.length === 1 && ids[0] !== "cha", editor: open ? { ...intelEditor(subject, open, lie, { stored, lies, realText }), side } : null };
  });
  return { lines };
}

function intelEditor(subject, cell, lie, { stored, realText }) {
  const fact = cell.id;
  const draft = lie?.draft;
  const iwr = IWR_KEYS.includes(fact);
  const real = factValue(subject, fact);
  const entries = iwr ? (Array.isArray(draft) ? draft : []).map((entry, index) => ({
    index, hasValue: false, value: 0,
    options: [...new Set([entry.type, ...(fact === "conditions" ? LIE_CONDITIONS : LIE_DAMAGE_TYPES)])].filter(Boolean).map(type => ({ value: type, label: type.replace(/-/g, " "), on: type === entry.type }))
  })) : [];
  return {
    fact, label: cell.label, iwr, entries, none: iwr && !entries.length,
    value: iwr ? "" : fact === "hp" ? number(draft) : factText(fact, draft), step: fact === "hp" ? 5 : 1,
    real: realText(fact), differs: !sameFact(fact, draft, real), known: stored.has(fact), lie: cell.lie
  };
}

function defensesComposer(actor, state, env) {
  const self = state.subject !== "target";
  const presentation = env.presentation ?? {};
  const isGM = Boolean(globalThis.game?.user?.isGM);
  const subject = self ? actor : presentation.actor ?? null;
  const token = self ? actorToken(actor) : presentation.token ?? null;
  const unknown = "?";
  // The defenses as the header's key numbers; health, conditions, vulnerabilities, resistances and immunities as tag rows;
  // the GM's reveal switches as a table. Facts the party hasn't learned read "?" for players.
  let stats, iwrRows, health, level;
  if (self) {
    const iwr = defenses(actor);
    stats = [{ key: "ac", value: armorClass(actor) }, ...SAVE_KEYS.map(key => ({ key, value: saveModifier(actor, key) }))].map(stat => ({ ...stat, known: stat.value !== null }));
    iwrRows = IWR_KEYS.map(key => ({ key, known: true, complete: true, entries: (iwr[key] ?? []).map(entry => ({ label: entry.label, value: entry.value, type: entry.type, known: true })) }));
    const hp = hitPoints(actor);
    health = hp.max ? { exact: true, value: `${number(hp.value)}/${number(hp.max)}`, percent: Math.round(100 * Math.max(0, Math.min(1, number(hp.value) / number(hp.max)))), state: "" } : null;
    level = null;
  } else {
    stats = [{ key: "ac", value: presentation.ac, known: presentation.ac !== null && presentation.ac !== undefined }, ...(presentation.saves ?? []).map(save => ({ key: save.key, value: save.value, known: save.known }))];
    const all = defenses(subject);
    const stored = new Set(subject ? knownFacts(partyKey(null), creatureKey(subject)) : []);
    iwrRows = IWR_KEYS.map(key => {
      const view = presentation.iwr?.[key] ?? { known: false, complete: false, entries: [] };
      // The GM sees every entry, each marked by whether the party knows it; a player sees only what's known.
      const entries = isGM
        ? (all?.[key] ?? []).map(entry => ({ label: entry.label, value: entry.value, type: entry.type, fact: `${key}:${iwrSlug(entry.label)}`,
          known: stored.has(key) || [entry.name, entry.label, entry.type].some(label => label && stored.has(`${key}:${iwrSlug(label)}`)) }))
        : (view.entries ?? []).map(label => ({ label, known: true }));
      return { key, known: isGM || view.known, complete: isGM || view.complete, entries };
    });
    const h = presentation.health ?? {};
    const segs = !h.exact && h.segments?.total ? h.segments : null;
    health = h.visible ? { exact: Boolean(h.exact), value: h.exact ? `${h.value}/${h.max}` : h.state ?? "", bar: h.bar !== false, segs: segs?.total ?? 0,
      percent: segs ? Math.round(100 * segs.filled / segs.total) : h.percent ?? 0, state: h.exact ? h.state ?? "" : "", stateId: h.stateId ?? "" } : null;
    level = presentation.level;
  }
  const conditions = (self ? activeConditions(actor) : presentation.conditions ?? []).map(condition => ({ label: condition.value ? `${condition.name} ${condition.value}` : condition.name }));
  const statLabel = key => (key === "ac" ? L(P("Saves.ac")) : abilityShort(key));
  const chips = stats.map(stat => ({
    id: stat.key === "ac" ? "dc" : `stat-${stat.key}`, icon: stat.key === "ac" ? "fa-solid fa-shield-halved" : "",
    value: stat.known ? (stat.key === "ac" ? String(stat.value) : signed(stat.value)) : unknown, label: statLabel(stat.key), tone: stat.known ? "" : "unk"
  }));
  const reveal = !self && presentation.grantable ? INTEL_FACTS.map(fact => {
    const entry = presentation.facts?.find(item => item.id === fact.id);
    return { key: `fact:${fact.id}`, label: factLabelOf(fact.id), on: entry?.known === true, partial: entry?.known === "partial" };
  }) : null;
  const knownCount = reveal ? reveal.filter(item => item.on).length : 0;
  const iwrCaption = key => L(P(`IwrShort.${key}`));
  const rows = iwrRows.map(row => ({
    key: row.key, caption: iwrCaption(row.key),
    tags: row.entries.map(entry => ({ label: entry.label, cls: `${row.key}${entry.known ? " on" : ""}`, fact: isGM && !self ? entry.fact : "" })),
    none: row.known && row.complete && !row.entries.length, unknown: !row.known, partial: row.known && !row.complete
  }));
  const kinds = self || isGM || presentation.intel?.everything ? [creatureTypeLabel(subject), configLabel("actorSizes", subject?.system?.traits?.size)] : [];
  const footer = { plan: false, hold: null, primary: null, secondary: null };
  if (!self && presentation.grantable) footer.secondary = { label: L(P("ResetIntel")), icon: "fa-solid fa-eraser", action: "resetIntel", disabled: false };
  if (!self && presentation.canRecall && env.shortcuts?.recall) footer.primary = { label: L(P("RecallKnowledge")), cost: ACTION_COST, icon: "fa-solid fa-brain", action: "recall", disabled: false, reason: "" };
  else footer.primary = DONE();
  return {
    kind: "defenses", subject: self ? "self" : "target", title: self ? actor.name : presentation.name ?? L("ARCHUD.ActionHud.TargetPanel.None"),
    subtitle: "",
    chips,
    art: {
      img: subject ? actorArt(subject, token) : "", icon: "fa-solid fa-dragon", color: "var(--ah-c-armor)", big: "", small: "",
      artline: artLine([self ? classLine(actor) : level === null || level === undefined ? "" : F(D("CR"), { cr: crText(level) }), ...kinds]),
      views: quickArt(), rows: null, nums: null
    },
    intel: { health, conditions, reveal, revealCount: reveal ? `${knownCount}/${reveal.length}` : "", rows, gm: isGM && !self,
      table: reveal && subject ? intelTable(subject, state.lie?.actor === subject.id ? state.lie : null) : null, knownCount: reveal ? `${knownCount}/${reveal.length}` : "" },
    groups: [],
    foot: footer
  };
}

/* ---------- people and lists ---------- */

function memberComposer(member, env) {
  const party = env.party?.members?.find(entry => entry.id === member?.id);
  return {
    kind: "member", title: member?.name ?? "", subtitle: party?.status ?? "",
    chips: (party?.numbers ?? []).map(entry => ({ id: `n-${entry.key}`, icon: entry.key === "armor" ? "fa-solid fa-shield-halved" : "fa-solid fa-heart", value: String(entry.value), label: L(entry.short), tone: "" })),
    art: { img: actorArt(member, member?.getActiveTokens?.()[0]), icon: "fa-solid fa-user", color: "var(--ah-accent)", big: "", small: party?.status ?? "", nums: null,
      views: [{ id: "quick", label: "ARCHUD.ActionHud.Views.quick", icon: "fa-solid fa-image", active: true }], rows: null },
    memberRows: (party?.bars ?? []).filter(bar => bar.known),
    member: { id: member?.id, canOpen: Boolean(member?.isOwner), canTarget: Boolean(member?.getActiveTokens?.()[0]) },
    foot: { plan: false, hold: null, primary: null }
  };
}

/** The party in the middle: a card per member in turn order; Sheet, Target and Pin on each. */
function partyComposer(actor, env) {
  const cards = partyCards(actor, { pins: env.preferences?.partyPins ?? [] });
  return { kind: "party", title: L("ARCHUD.ActionHud.Party.Label"), subtitle: "", chips: [], partyCards: cards, foot: null };
}

const LIST_EMPTY = Object.freeze({ plan: "ARCHUD.ActionHud.Plan.Empty", held: "ARCHUD.ActionHud.Held.Empty" });

function listComposer(kind, entries, { title, subtitle, primary = null, secondary = null }) {
  return { kind, title, subtitle, chips: [], list: entries, empty: entries.length || !LIST_EMPTY[kind] ? "" : L(LIST_EMPTY[kind]), foot: { plan: false, hold: null, primary, secondary } };
}

/** What a step of this turn took: the action, the bonus action, the reaction, movement, or nothing. */
export function spentCost(record) {
  const spent = record?.spent ?? {};
  if (spent.type === "legendary") return { legendary: true, count: number(spent.count, 1) };
  if (spent.count && COSTS[spent.type]) return COSTS[spent.type];
  return record?.type === "movement" && !spent.count ? null : FREE_COST;
}

/** This turn as a table: step, the action (and its weapon), what it took, its result, Undo to here. */
function historyRow(record, index, state, env) {
  const action = record.actionId ? env.actions?.find(entry => entry.id === record.actionId) : null;
  const moved = record.type === "movement";
  const degree = record.result?.degree ?? null;
  return {
    index, step: index + 1, name: record.actionName, item: moved ? [record.feet ? `${record.feet} ${gridUnits().unit}` : "", record.item].filter(Boolean).join(" · ") : record.item || "",
    img: ownImage(record.img || action?.img), icon: moved ? "fa-solid fa-person-running" : action?.icon ?? "fa-solid fa-bolt",
    cost: spentCost(record), partOf: record.partOf || "",
    result: degree || record.result?.total ? { cls: degree ?? "none", label: degree ? (record.attack ? attackLabel(degree) : saveLabel(degree)) : "", total: record.result.total ?? "" } : null,
    selected: state.historySelection?.includes(String(index)) ?? false, selectable: !moved && Boolean(record.actionId)
  };
}

/* ---------- conditions ---------- */

/** Whether this user may read the text of what put an effect on a creature: a spell's rules, or an item they can open. */
const mayRead = item => Boolean(item) && (item.type === "spell" || Boolean(globalThis.game?.user?.isGM) || Boolean(item.testUserPermission?.(globalThis.game?.user, "OBSERVER")));

/**
 * What a condition does, as blocks: its own effect's text, else the system's rules page, else the text of the spell or
 * feature it comes from. What a creature concentrates on is told by its spell.
 */
export function conditionText(actor, condition) {
  const effect = actor?.effects?.get?.(condition.id) ?? list(actor?.allApplicableEffects?.()).find(entry => entry.id === condition.id);
  const item = condition.item ?? effectItem(effect);
  const open = mayRead(item);
  if (condition.slug === "concentrating") return open ? rulesBlocks(itemText(item), item) : [];
  const own = rulesBlocks(effect?.description, item);
  if (own.length) return own;
  const page = rulesBlocks(pageText(conditionReference(condition.slug)));
  return page.length || !open ? page : rulesBlocks(itemText(item), item);
}

/** The same on one line. */
export const conditionWords = (actor, condition) => conditionText(actor, condition).map(block => [block.label || block.head, block.parts?.map(part => part.text).join("")].filter(Boolean).join(" ")).filter(Boolean).join(" ");

/** What a creature concentrates on, as the Conditions view's first rows. */
export const concentrationRows = actor => concentration(actor).map(entry => {
  const row = { ...entry, slug: "concentrating", value: null, valued: false, conc: true };
  return { ...row, text: [L(D("ConcentratingOn")), conditionWords(actor, row)].filter(Boolean).join(". ") };
});

/**
 * Every condition and effect on a creature: its picture, name, level with − and + (Exhaustion), its text and a remove
 * button; what it concentrates on comes first, with End. An Add row for any other condition.
 */
function conditionsComposer(actor, state) {
  if (!actor) return null;
  const canEdit = Boolean(actor.isOwner);
  const held = concentrationRows(actor).map(row => ({ ...row, canEdit, focus: row.id === state.conditionId }));
  const rows = activeConditions(actor).map(condition => ({
    ...condition, valued: condition.slug === "exhaustion", text: conditionWords(actor, condition),
    canEdit: canEdit && (condition.own || Boolean(actor.effects?.get?.(condition.id))), focus: condition.id === state.conditionId
  }));
  const have = new Set(rows.map(row => row.slug).filter(Boolean));
  const all = allConditions().filter(entry => !have.has(entry.slug) && entry.slug !== "concentrating");
  const byName = (a, b) => a.name.localeCompare(b.name);
  const choices = [...all.filter(entry => entry.condition).sort(byName), ...all.filter(entry => !entry.condition).sort(byName)];
  return {
    kind: "conditions", subject: state.subject || "self", tokenId: state.tokenId ?? "", title: L(P("Conditions.Title")), subtitle: actor.name, chips: [], conditionRows: [...held, ...rows], conditionAdd: canEdit && choices.length ? { choices } : null,
    list: [], empty: rows.length || held.length ? "" : L(P("Conditions.None")),
    foot: { plan: false, hold: null, secondary: null, primary: DONE() }
  };
}

function historyComposer(state, env) {
  const rows = env.history.map((record, index) => historyRow(record, index, state, env));
  const selected = rows.filter(entry => entry.selected && entry.selectable).length;
  return { ...listComposer("history", [], {
    title: L("ARCHUD.ActionHud.History.Title"), subtitle: "",
    secondary: { label: L("ARCHUD.ActionHud.History.Save"), icon: globalThis.CONFIG?.Macro?.sidebarIcon ?? "fa-solid fa-code", action: "saveMacro", disabled: !selected },
    primary: { label: L("ARCHUD.ActionHud.History.UndoLast"), icon: "fa-solid fa-rotate-left", action: "undoLast", disabled: !rows.length }
  }), historyRows: rows, empty: "" };
}

/** The plan against the turn it is for: what each step will take, with the attacks an Attack action already holds. */
function planComposer(state, env, actor) {
  let attacks = 0;
  const entries = env.planned.map((entry, index) => {
    const action = env.actions.find(candidate => candidate.id === entry.actionId);
    const owner = action?.ownerActor ?? actor;
    let cost = action ? costOf(action, entry.selections, { actor: owner }) : null;
    if (action?.attack && cost?.actions) {
      if (attacks > 0) { attacks -= 1; cost = FREE_COST; }
      else attacks = openAttacks(turnProfile(owner), { action }).max - 1;
    }
    return { id: entry.id, step: index + 1, name: action?.name ?? entry.actionId, icon: action?.icon ?? "fa-solid fa-list-check", cost, missing: !action,
      targets: entry.targets.map(target => visibleName(globalThis.fromUuidSync?.(target.uuid) ?? null, target.name)).join(", ") };
  });
  return listComposer("plan", entries, {
    title: L("ARCHUD.ActionHud.Plan.Title"), subtitle: "",
    secondary: { label: L("ARCHUD.ActionHud.Plan.Clear"), icon: "fa-solid fa-trash", action: "clearPlan", disabled: !entries.length },
    primary: { label: L("ARCHUD.ActionHud.Plan.Run"), icon: "fa-solid fa-play", action: "runPlan", disabled: !entries.length || !env.turn?.yours }
  });
}

function heldComposer(env) {
  const entries = env.held.map(entry => ({ id: entry.id, name: entry.name, icon: "fa-solid fa-hand", img: entry.img,
    trigger: L(`ARCHUD.ActionHud.Hold.Triggers.${entry.trigger}`), cost: COSTS.reaction, held: true }));
  return listComposer("held", entries, { title: L("ARCHUD.ActionHud.Held.Title"), subtitle: L("ARCHUD.ActionHud.Held.Subtitle") });
}

const HOLD_ICONS = Object.freeze({ enemyNear: "fa-solid fa-person-walking-arrow-right", targetMoves: "fa-solid fa-arrows-left-right", allyCalls: "fa-solid fa-bullhorn", foeAttacks: "fa-solid fa-hand-fist" });

/** Ready: the same composer with the triggers on top. The action now; what is readied takes the reaction when it happens. */
function holdComposer(base, state) {
  const trigger = HOLD_TRIGGERS.includes(state.selections?.holdTrigger) ? state.selections.holdTrigger : HOLD_TRIGGERS[0];
  return {
    ...base, holding: true, out: null, stats: null, levelRow: null, rules: null,
    groups: [pickGroup("trigger", L("ARCHUD.ActionHud.Hold.Until"), "holdTrigger", HOLD_TRIGGERS.map(id => ({ value: id, label: L(`ARCHUD.ActionHud.Hold.Triggers.${id}`), icon: HOLD_ICONS[id] })), trigger)],
    foot: { plan: false, hold: null, secondary: { label: L("ARCHUD.ActionHud.Hold.Cancel"), icon: "fa-solid fa-xmark", action: "cancelHold" },
      primary: { label: L(P("Ready")), cost: ACTION_COST, icon: "fa-solid fa-hand", action: "confirmHold", disabled: false, reason: "" } }
  };
}

/* ---------- a macro: what it does before it runs ---------- */

const escapeText = text => String(text).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]);

/** A dnd5e hotbar macro's item, read from its script (dnd5e.documents.macro.rollItem("Longsword", {activityId: …})). */
export function systemMacroStep(command, actor) {
  const used = String(command ?? "").match(/macro\.rollItem\(\s*(["'`])((?:\\.|(?!\1).)+)\1\s*(?:,\s*(\{[\s\S]*?\}))?\s*\)/);
  if (!used) return null;
  const name = used[2].replace(/\\(.)/g, "$1");
  const options = Object.fromEntries([...String(used[3] ?? "").matchAll(/["']?(\w+)["']?\s*:\s*["'`]([^"'`]*)["'`]/g)].map(match => [match[1], match[2]]));
  const item = list(actor?.items).find(entry => (options.activityId && entry.system?.activities?.has?.(options.activityId)) || entry.name === name || entry.system?.identifier === options.identifier) ?? null;
  return { item, name: item?.name ?? name, activity: options.activityId ?? options.activityName ?? "", selections: {} };
}

/** The action a macro step stands for on this character, and what it was set to (the skill, the spell's level). */
function macroRow(step, action, index, actor) {
  const kind = action?.kind ?? step.kind;
  const picks = step.selections ?? {};
  const skill = picks.statistic ? configLabel("skills", picks.statistic) || titleCase(picks.statistic) : "";
  const level = kind === "spell" && step.cast?.level ? F(P("Rank"), { rank: step.cast.level }) : "";
  return {
    step: index + 1, img: ownImage(action?.img), icon: action?.icon ?? "fa-solid fa-bolt",
    name: action?.name ?? step.name, item: skill || level,
    cost: action ? costOf(action, picks) : null, missing: !action,
    why: action ? "" : F("ARCHUD.ActionHud.Macro.NotOn", { actor: actor?.name ?? "" })
  };
}

/* ---------- a macro's edit mode ---------- */

/** A step's choices as the table reads them: the skill with its modifier, the mode, the level, the roll's toggles. */
function stepSummary(step, action, actor) {
  const picks = step.selections ?? {};
  const parts = [];
  if (picks.statistic) {
    const mod = Number(actor?.system?.skills?.[picks.statistic]?.total);
    parts.push({ num: Number.isFinite(mod) ? signed(mod) : "", text: configLabel("skills", picks.statistic) || titleCase(picks.statistic) });
  }
  if (picks.as && picks.as !== "part") parts.push({ text: picks.as.startsWith("extra:") ? actor?.items?.get?.(picks.as.slice(6))?.name ?? L(D("Way.cleave")) : L(D(`Way.${picks.as}`)) });
  if (picks.mode) parts.push({ text: configLabel("attackModes", picks.mode) || titleCase(picks.mode) });
  if (picks.take) parts.push({ text: L(`ARCHUD.ActionHud.Standard.${picks.take}`) });
  if (picks.choice) parts.push({ text: L(`ARCHUD.ActionHud.Standard.Choice.${picks.choice}`) });
  if ((action?.kind ?? step.kind) === "spell" && step.cast?.level) parts.push({ text: F(P("Rank"), { rank: step.cast.level }) });
  if (picks.activity) {
    const choice = action?.choices?.find?.(entry => entry?.id === picks.activity);
    if (choice?.name && action.choices.length > 1) parts.push({ text: choice.name });
  }
  if (Number(picks.bonus)) parts.push({ text: signed(Number(picks.bonus)) });
  const toggles = [];
  if (picks.secret) toggles.push({ icon: "fa-solid fa-eye-slash", label: L("ARCHUD.ActionHud.Macro.Secret") });
  if (picks.twice === "keep-higher") toggles.push({ icon: "fa-solid fa-angles-up", label: L(P("FortuneTip")) });
  if (picks.twice === "keep-lower") toggles.push({ icon: "fa-solid fa-angles-down", label: L(P("MisfortuneTip")) });
  return { parts, toggles };
}

const PICK_KINDS = [["all", null], ["strikes", ["strike"]], ["actions", ["system-action", "item-action", "action"]], ["spells", ["spell"]], ["items", ["consumable"]]];

/** New: the character's own actions to add, by kind (search filters them in place). A companion's can't be a step. */
function macroPicker(actions, edit) {
  const pool = actions.filter(action => !["macro", "command"].includes(action.kind) && !action.actorUuid);
  const kinds = PICK_KINDS.map(([id, list]) => ({ id, label: L(`ARCHUD.ActionHud.Macro.Kind.${id}`), count: list ? pool.filter(action => list.includes(action.kind)).length : pool.length, on: (edit.kind ?? "all") === id }))
    .filter(kind => kind.id === "all" || kind.count);
  const list = PICK_KINDS.find(([id]) => id === (edit.kind ?? "all"))?.[1] ?? null;
  const query = String(edit.query ?? "").trim().toLowerCase();
  const items = pool.filter(action => !list || list.includes(action.kind)).map(action => ({
    id: action.id, name: action.name, img: ownImage(action.img), icon: action.icon ?? "fa-solid fa-bolt",
    cost: costOf(action, {}), search: String(action.name ?? "").toLowerCase(), hidden: Boolean(query) && !String(action.name ?? "").toLowerCase().includes(query)
  }));
  return { query: edit.query ?? "", kinds, items, placeholder: L("ARCHUD.ActionHud.Search") };
}

/** The picked step's own rows, as its composer has them (without its damage, which is nothing to pick). */
function macroStepView(actor, step, action, env) {
  if (!action) return null;
  const view = buildComposer(actor, { composer: { kind: "action", actionId: action.id, selections: { ...(step.selections ?? {}) } } }, { ...env, ownerEconomy: null });
  if (!view) return null;
  return {
    actionId: action.id, kind: view.kind ?? "",
    groups: (view.groups ?? []).filter(group => group.id !== "damage"),
    levelRow: view.levelRow ?? null, variantCards: [], rollBar: view.foot?.rollBar ?? null
  };
}

function macroEditView(actor, macro, edit, env) {
  const actions = env.actions ?? [];
  const found = resolveSteps(actor, edit.steps, actions);
  const picked = edit.adding ? null : edit.pick ?? null;
  const rows = edit.steps.map((step, index) => {
    const row = macroRow(step, found[index], index, actor);
    const summary = stepSummary(step, found[index], actor);
    const sub = ["", ...summary.parts.map(part => [part.num, part.text].filter(Boolean).join(" ")), ...summary.toggles.map(toggle => toggle.label)].filter(Boolean).join(" · ");
    return { ...row, index, on: index === picked, sum: summary.parts, toggles: summary.toggles, sub };
  });
  const step = picked !== null ? macroStepView(actor, edit.steps[picked], found[picked], env) : null;
  return {
    split: picked !== null || Boolean(edit.adding), rows, adding: Boolean(edit.adding), next: rows.length + 1,
    picker: edit.adding ? macroPicker(actions, edit) : null, step,
    labels: { new: L("ARCHUD.ActionHud.Macro.New"), remove: L("ARCHUD.ActionHud.Macro.Remove"), choices: L("ARCHUD.ActionHud.Macro.Choices"), action: L("ARCHUD.ActionHud.History.Action"), cost: L("ARCHUD.ActionHud.History.Cost") }
  };
}

function macroComposer(actor, state, env) {
  const macro = globalThis.game?.macros?.get?.(state.macroId);
  if (!macro) return null;
  const history = macro.flags?.[MODULE_ID]?.history;
  const own = history ? null : systemMacroStep(macro.command, actor);
  const steps = history?.steps ?? (own ? [own] : []);
  const actions = env.actions ?? [];
  const found = own ? [own.item ? actions.find(action => action.itemId === own.item.id && (!own.activity || action.activityId === own.activity)) ?? actions.find(action => action.itemId === own.item.id) ?? null : null] : resolveSteps(actor, steps, actions);
  const rows = steps.map((step, index) => macroRow(step, found[index], index, actor));
  const item = own?.item ?? null;
  const rules = item ? rulesBlocks(itemText(item), item) : [];
  const rulesOpen = rules.length ? state.rulesOpen ?? true : false;
  const editable = Boolean(history) && macro.isOwner !== false;
  const edit = editable && state.macroEdit ? macroEditView(actor, macro, state.macroEdit, env) : null;
  const sheet = macro.isOwner === false ? null : { action: "editMacro", icon: "fa-solid fa-file-lines", label: L(P("Sheet")) };
  const pen = editable ? { on: Boolean(edit), label: L("ARCHUD.ActionHud.Macro.Edit") } : null;
  return {
    // A picked step's rows look as in its own composer (its kind's class: k-action, k-weapon…).
    kind: "macro", stepKind: edit?.step?.kind ?? "", title: macro.name, subtitle: "", chips: [], macroEdit: edit,
    art: { img: ownImage(macro.img) || ownImage(item?.img), icon: globalThis.CONFIG?.Macro?.sidebarIcon ?? "fa-solid fa-code", color: "var(--pf-blue)", big: "", small: "", artline: "", nums: null, views: quickArt(), rows: null },
    groups: [], macroRows: edit ? [] : rows,
    // Any other macro: its script (or a chat macro's text), as Foundry's macro window shows it.
    // Escaped here with its line breaks as &#10;: Handlebars indents every line a partial writes, inside <pre> too.
    code: steps.length ? "" : escapeText(String(macro.command ?? "").trim() || " ").replace(/\r?\n/g, "&#10;"),
    rules: rules.length ? rules : null, rulesOpen,
    foot: edit ? {
      plan: false, hold: null, secondary: sheet, edit: pen, rollBar: edit.step?.rollBar ?? null,
      cancel: { action: "macroCancel", label: L("ARCHUD.ActionHud.Macro.Cancel") },
      primary: { label: L("ARCHUD.ActionHud.Macro.Save"), icon: "fa-solid fa-check", action: "macroSave", cost: null, disabled: !edit.rows.length, reason: "" }
    } : {
      plan: false, hold: null, secondary: sheet, edit: pen,
      rules: rules.length ? { label: L(P("Rules")), on: rulesOpen } : null,
      primary: { label: L("ARCHUD.ActionHud.Macro.Run"), icon: "fa-solid fa-play", action: "runMacro", cost: rows.length === 1 ? rows[0].cost : null, disabled: macro.canExecute === false, reason: "" }
    }
  };
}

/** After a Study check: which fact the player wants to know. Facts the party knows show what it knows. */
function askComposer(actor, composer, env) {
  const presentation = env.askPresentation ?? null;
  if (!presentation?.selected) return null;
  const base = defensesComposer(actor, { subject: "target" }, { ...env, presentation });
  const level = presentation.level;
  const iwr = Object.fromEntries((presentation.iwrRows ?? []).map(row => [row.key, row]));
  const health = presentation.health ?? {};
  const known = {
    level: level !== null && level !== undefined ? crText(level) : null,
    hp: health.exact ? `${health.value}/${health.max}` : null,
    ac: presentation.ac !== null && presentation.ac !== undefined ? String(presentation.ac) : null,
    ...Object.fromEntries((presentation.saves ?? []).map(save => [save.key, save.known ? signed(save.value) : null])),
    ...Object.fromEntries(IWR_KEYS.map(key => [key, iwr[key]?.known && iwr[key]?.complete ? iwr[key].text : null]))
  };
  const tiles = INTEL_FACTS.map(({ id }) => ({ id, label: L(P(`FactName.${id}`)), known: known[id] !== null && known[id] !== undefined, value: known[id] ?? "", on: composer.pick === id }));
  return {
    ...base, kind: "ask", title: L(P("RecallKnowledge")),
    intel: { ask: tiles },
    foot: { plan: false, hold: null, secondary: null, primary: { label: L(P("Ask")), icon: "fa-solid fa-brain", action: "askSend", disabled: !composer.pick, reason: "" } }
  };
}

/** The GM's questions: bad failures on a fact a player asked about, waiting for a false answer. */
function questionsComposer(env) {
  const rows = env.questionRows ?? [];
  return { kind: "questions", title: L(P("Question.Title")), subtitle: "", chips: [], list: [], questionRows: rows,
    empty: rows.length ? "" : L(P("Question.Empty")), foot: null };
}

/** The GM's damage queue: every hit waiting in the scene, oldest first, applied or dismissed from its row. */
function damageQueueComposer(env) {
  const rows = env.damageQueue ?? [];
  return { kind: "damage", title: L("ARCHUD.ActionHud.Queue.Title"), subtitle: "", chips: [], list: [], queueRows: rows,
    empty: rows.length ? "" : L("ARCHUD.ActionHud.Queue.Empty"), foot: null };
}

/* ---------- entry point ---------- */

export function buildComposer(actor, state, env) {
  const composer = state.composer ?? {};
  const kind = composer.kind;
  if (kind === "conditions") return conditionsComposer(composer.subject === "target" ? globalThis.canvas?.tokens?.get?.(composer.tokenId)?.actor ?? null : actor, composer);
  if (kind === "history") return historyComposer(composer, env);
  if (kind === "plan") return planComposer(composer, env, actor);
  if (kind === "held") return heldComposer(env);
  if (kind === "damage") return globalThis.game?.user?.isGM ? damageQueueComposer(env) : null;
  if (kind === "questions") return globalThis.game?.user?.isGM ? questionsComposer(env) : null;
  if (kind === "ask") return askComposer(actor, composer, env);
  if (kind === "defenses") return defensesComposer(actor, composer, env);
  if (kind === "member") return memberComposer(globalThis.game?.actors?.get?.(composer.memberId), env);
  if (kind === "party") return partyComposer(actor, env);
  if (kind === "macro") return macroComposer(actor, composer, env);
  const action = env.actions.find(entry => entry.id === composer.actionId);
  if (!action) return null;
  const owner = action.ownerActor ?? actor;
  const scoped = { ...env, owner };
  let view;
  if (action.kind === "strike") view = strikeComposer(owner, action, composer, scoped);
  else if (action.kind === "system-action") view = standardComposer(owner, action, composer, scoped);
  else if (action.kind === "command") view = commandComposer(owner, action, scoped);
  else if (["spell", "item-action", "consumable"].includes(action.kind)) view = activityComposer(owner, action, composer, scoped);
  else view = providedComposer(owner, action, composer, scoped);
  if (!view) return null;
  if (composer.holding) view = holdComposer(view, composer);
  // The GM's pen: change what an action costs and does (custom-actions.mjs).
  if (["item-action", "system-action"].includes(action.kind) && !action.actorUuid && globalThis.game?.user?.isGM) changeEditor(view, composer);
  view.actionId = action.id;
  // The rules text sits behind a button in the footer, so the composer's rows never run under it.
  if (view.rules?.length) {
    // A composer with nothing else in its body (Help, an item to use) opens on its rules.
    const bare = !view.groups?.length && !view.stats && !view.levelRow && !view.facts && !(view.out?.card || view.out?.cards) && !view.intel && !view.custom;
    view.rulesOpen = composer.rulesOpen ?? bare;
    if (view.foot) view.foot.rules = { label: L(P("Rules")), on: view.rulesOpen };
  } else view.rules = null;
  endTurnFoot(view, composer, env);
  return view;
}

const X = key => `ARCHUD.ActionHud.Activity.${key}`;

/** Commanding a companion: what it is, and the one button. */
function commandComposer(owner, action, env) {
  const companion = action.companion ?? null;
  const footer = foot(owner, action, {}, { verb: "ARCHUD.ActionHud.Companion.CommandShort", icon: "fa-solid fa-bullhorn", plan: false, economy: env.ownerEconomy });
  return {
    kind: "action", title: action.name, subtitle: "", chips: [], groups: [], summary: "", rules: [], out: null,
    art: { img: actorArt(companion) || action.img, icon: "fa-solid fa-bullhorn", color: "var(--ah-k-action)", big: "", small: "", artline: artLine([classLine(companion)]), nums: null, views: quickArt(), rows: null },
    foot: { ...footer, hold: null }
  };
}

/** An action another module added (registerHudActionProvider): its name, text and a button. */
function providedComposer(owner, action, state, env) {
  const footer = foot(owner, action, state.selections ?? {}, { economy: env.ownerEconomy });
  return {
    kind: "action", title: action.name, subtitle: "", chips: [targetChip(env)], groups: [], summary: "", rules: action.description ? rulesBlocks(action.description) : [], out: null,
    art: { img: ownImage(action.img), icon: action.icon ?? "fa-solid fa-star", color: "var(--ah-k-action)", big: "", small: "", artline: artLine(action.traits ?? []), nums: null, views: quickArt(), rows: null },
    foot: footer
  };
}

/** What an action can be given to include, in the editor's words. */
const includeLabel = kind => (["dash", "disengage", "dodge"].includes(kind) ? L(`ARCHUD.ActionHud.Standard.${kind}`) : L(X(`Kind.${kind}`)));

/**
 * The pen in the footer opens the editor in the composer's place: what it costs, how many attacks it holds, who it's
 * for, and what it includes. Reset (as written), Cancel and Save replace the footer.
 */
function changeEditor(view, composer) {
  const draft = composer.cx;
  const pen = { action: "cxEdit", label: L(X("Change")), on: Boolean(draft) };
  if (!draft) {
    if (view.foot) view.foot.edit = pen;
    return;
  }
  const kinds = row => [...new Set([...CHANGE_KINDS, row.kind])].filter(Boolean).map(kind => ({ value: kind, on: kind === row.kind, label: includeLabel(kind) }));
  view.custom = {
    costs: CHANGE_COSTS.map(value => ({ value, label: L(D(`Cost.${value}`)), on: String(draft.cost) === value })),
    attacks: number(draft.attacks),
    whom: [{ value: "self", label: draft.actorName || L(X("Everyone")), on: draft.for === "self" }, { value: "all", label: L(X("Everyone")), on: draft.for === "all" }],
    includes: (draft.includes ?? []).map((row, index) => ({ index, count: number(row.count, 1), counted: ["action", "bonus"].includes(row.kind), kinds: kinds(row) })),
    labels: { costs: L(X("Costs")), attacks: L(X("Attacks")), whom: L(X("For")), includes: L(X("Includes")), add: L(X("AddPart")) }
  };
  Object.assign(view, { groups: [], out: null, stats: null, levelRow: null });
  view.foot = { edit: pen, reset: { action: "cxReset", label: L(X("ResetText")) }, alt: { action: "cxCancel", label: L(X("Cancel")) },
    primary: { action: "cxSave", label: L(X("Save")), icon: "fa-solid fa-check" } };
}

/** Whether anything of the turn is left to use: the action, the bonus action or attacks already paid for. */
const turnSpent = economy => Boolean(economy?.active) && economy.actions <= 0 && economy.bonus <= 0 && !creditsOpen(economy);

/**
 * On your turn with nothing left to use, the button that can't be used (Attack, Use, Cast) becomes End turn, split like
 * the All tab's, with a caret whose menu holds Undo last and the action itself (greyed, with why).
 */
function endTurnFoot(view, composer, env) {
  const primary = view.foot?.primary;
  if (!primary?.disabled || primary.action !== "useComposer" || !env.turn?.canEnd || !turnSpent(env.rawEconomy)) return;
  const menu = [
    { action: "undoLast", label: L("ARCHUD.ActionHud.History.UndoLast"), icon: "fa-solid fa-rotate-left", disabled: !env.counts?.history, why: "" },
    { action: "useComposer", label: [primary.label, view.title].filter(Boolean).join(" · "), icon: primary.icon, disabled: true, why: String(primary.reason ?? "").replace(/\.$/, "") }
  ];
  view.foot.endTurn = {
    verb: L("ARCHUD.ActionHud.Creature.NoActions"), label: L("ARCHUD.ActionHud.Turn.End"), menu, menuOpen: Boolean(composer.endMenu),
    menuTip: menu.filter(entry => !entry.disabled).map(entry => entry.label).join(", ") || primary.reason
  };
  view.foot.primary = null;
  if (view.foot.hold) view.foot.hold = { ...view.foot.hold, disabled: true };
}

/* ---------- a creature's picked row ---------- */

/** The text of what a row of the All tab or the creature panel does. */
export function creatureRowRules(actor, row) {
  if (!actor || !row) return [];
  if (row.actionSlug) return rulesBlocks(pageText(rulePage(standardAction(row.actionSlug)?.ruleKey)));
  const item = actor.items?.get?.(row.itemId) ?? null;
  return rulesBlocks(itemText(item), item);
}

/** The same as one line of plain text. */
export const rulesLine = (actor, row, limit = 400) => {
  const text = creatureRowRules(actor, row).map(block => [block.label || block.head, block.parts?.map(part => part.text).join("")].filter(Boolean).join(" ")).filter(Boolean).join(" ");
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
};

/**
 * An attack's result card: the result and total, and once damage is rolled the total, its breakdown and the apply
 * buttons. `holder` is whatever keeps the result: the composer's state, or the creature panel's last attack. With
 * Automation's Apply damage automatically on, a hit's damage is applied as it's rolled, so the card has no buttons.
 */
export function strikeOutcomeCard(owner, holder) {
  const result = holder?.result ?? null;
  if (!result) return holder?.check ? checkOutcomeCard(owner, holder.check) : null;
  const automatic = Boolean(setting("autoApplyDamage", false)) && (result.degree === "s" || result.degree === "cs");
  return {
    cls: `pt-ocard ${result.degree ?? "none"}`, degLabel: attackLabel(result.degree), total: String(result.total), reroll: heroButton(result.messageId, owner),
    damage: result.damage ? { total: String(result.damage.total), split: result.damage.split, detail: result.damage.detail ?? null,
      applies: automatic ? null : applyButtons(result.tokenId, { suggest: 1, applied: holder.applied }) } : null
  };
}

/** A check on the same card: the result, the total and the DC it met. */
/** `quiet`: without the DC, which says how strong the studied creature is. */
export function checkOutcomeCard(owner, check, { quiet = false } = {}) {
  if (!check) return null;
  return { cls: `pt-ocard ${check.degree ?? "none"}`, degLabel: check.degree ? saveLabel(check.degree) : "", total: check.total === null ? "" : String(check.total),
    dc: quiet || check.dc === null || check.dc === undefined ? "" : F(P("DC"), { dc: check.dc }), damage: null, reroll: heroButton(check.messageId, owner) };
}
