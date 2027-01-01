# Player guide

What each part of the HUD does. For the GM's side, see the [GM guide](gm-guide.md).

## Turning it on

The crossed-swords button in the Token controls turns ArcHUD on or off, for you only. Right-click it for the settings. Foundry's **Configure Settings** has the same switch, **Use ArcHUD**. With it off, Foundry's hotbar and player list come back, and the other players keep their HUD.

The HUD opens when an encounter starts and closes when it ends. Between encounters you get the exploration bar.

## Your character (left)

- **Portrait:** your Heroic Inspiration, your condition icons and what you're concentrating on. Hover over a condition to read it. Click one to open the Conditions page, where you can add or remove conditions and end your concentration.
- **HP and spell slots,** with your AC beside them.
- **Spell save DC, spell attack and Passive Perception.** Without spells, your Initiative takes their place.
- **Saves:** the die rolls each one. A dot marks the ones you're proficient in.
- **At 0 HP** the saves become your death saves.

The tab above shows whose turn it is, your initiative, and how many attacks you have left.

## Your target (right)

The creature you're targeting, with what the party has learned about it. With several targets you get a list, with what your last attack did to each. **Chat** switches this side to the chat log.

Before an encounter starts, this side rolls your initiative. Pick advantage or disadvantage on the card, and write a **Bonus or penalty** such as +1d4 or -2 if something gives you one.

**Study** makes a check about your target. **Intel** shows what the party has learned about it so far.

## Cards (middle)

The tabs along the bottom sort what you can do: All, Favorites, Saved, Actions, Attacks, Spells, Features, Checks, Items, Companions and Macros. If they don't all fit, the rest go under **More**.

- Click a card to open it, or press 1 to 9 and 0 for the first ten.
- Right-click a card to add it to Favorites or take it out. **Recent**, on the same tab, lists what you used last.
- Greyed-out cards can't be used right now, and say why.

**Actions** has what anyone can do: Dash, Disengage, Dodge, Help, Hide, Search, Study, Grapple, Shove and the rest. **Checks** has your skills, tools, ability checks and saves.

## The composer

Picking a card opens it here with its choices. **Back** or Esc returns to the cards.

**Attacks.** **As** says what the attack uses: one of the attacks you have left, the extra attack from Nick, your action, your bonus action, or your reaction. Attacks you get once a turn, such as Cleave, show here too. Pick the ammunition and the grip if there's a choice. A hit rolls its damage by itself, and a critical hit rolls critical damage. Heroic Inspiration rerolls the attack.

**Spells.** Pick the slot, the damage type, and the version if the spell has more than one. **Place area** puts the area on the map, and every creature inside is added. After you cast, each target shows its save and its damage. Click a result to change it if the table rules otherwise, then apply the damage. Four targets or more show as a list.

**Saves against you.** If your GM has **Ask players for saves** on, a button shows in the middle of your screen when your creature has to save. Click it to roll and see the result. It works with the HUD closed too.

![Chromatic Orb at level 2, with its six damage types and three slots left](images/chromatic-orb.webp)

- Scorching Ray, Eldritch Blast and the like roll their next attack from the same cast.
- A spell you can cast for free shows its uses, and needs no slot.
- A concentration spell says which one it ends.
- After Quickened Spell takes your bonus action, the next spell you cast goes with it.

**Features and items.** When you choose how much to spend, type it, step it, or press **Max**: the points of Lay on Hands, a wand's charges, or the slot Font of Magic turns into Sorcery Points.

**Checks.** Pick the skill to roll with, if the action allows more than one.

Every composer also has the rules text, the item's sheet, and send to chat. You can roll with advantage, disadvantage or a bonus, or hide the roll from the other players.

## The bar

From the left: your action, bonus action and reaction, then how far you can still move. Each one is solid while you have it and hollow once it's used. Then the tabs, your companions, and these tools:

- **Readied:** an action you paid for with **Ready**. It costs your action, then fires later with your reaction. If it's still there when your next turn starts, it's lost.
- **Plan:** actions you lined up with **Add to plan**. **Run plan** uses them in order, against the targets you planned them for.
- **Action History:** what you did this turn, with its cost and result.

## Undo

Undo gives back the action, bonus action, reaction and attacks. It also takes back the damage it did and the conditions it set, returns the spell slot, use or ammunition it spent, and moves your token back. Undo on any row goes back to before that action.

Deleting an action's chat card gives the action back as well, but leaves the damage.

## Movement

On your turn, moving your token uses up your Speed in feet, and standing up takes half of it. When you go past your Speed, ArcHUD takes Dash for you, with your bonus action if a feature lets you. The GM can have it only show how far past you are.

## Rolling from your sheet

Attacks, spells and features you use from the character sheet or a chat card still spend your action, bonus action or reaction.

## When you get hit

A flag on your portrait shows the damage waiting. Click it for who hit you, the result, and **Full**, **Half** and **×2**. Several hits wait in order. Right-click the flag to drop a hit without taking it. If the GM applies damage automatically, you won't see the flag.

## Death saves

At 0 HP you roll your death save on the HUD, once on each of your turns. A natural 20 puts you back up with 1 HP. Damage you take at 0 HP counts as one failed save, or two from a critical hit.

## The party

**Party**, above the cards, opens a card for each party member with their HP, Heroic Inspiration and conditions. You can target them, open their sheet, or pin them to the HUD.

## Companions

Beasts, familiars and summoned creatures act on their master's turn, so their faces sit on your bar. Click one to open its HUD. Each has its own action, bonus action, reaction and movement.

Some wait until you **Command** them, which usually takes your bonus action. A companion with its own initiative takes its own turn instead.

## Macros

Tick rows in Action History and press **Save as a Macro**. It goes in your macros and on the first free hotbar slot.

- With ArcHUD on, the macro uses the HUD: it spends your turn and can be undone.
- With ArcHUD off, or in a world without it, the same macro rolls straight through the D&D 5e system.

On the **Macros** tab, clicking a macro shows its steps. **Run** plays it, and the pen edits it: add, remove or reorder steps, or change a step's choices.

## Out of combat

The exploration bar shows your portrait, HP and conditions, with buttons for your sheet and the party sheet. Its menus roll checks, saves, skills and tools. **Initiative** in Checks rolls and joins the encounter. The eye makes your rolls secret, for the GM only. **Rest** shows your Hit Dice and holds Short Rest and Long Rest, and the GM can rest the whole party from it.

The party button needs a party. The GM makes an Actor of type **Group**, adds the characters to it, and lets the players see it. With more than one group, right-click the one to use in the Actors tab and pick **Set as Primary Party**.

## Limits

- Shield, Uncanny Dodge and other reactions to a hit are yours to use before you take the damage. ArcHUD doesn't stop to ask.
- A feature that changes your turn only in its text is read from its wording. If ArcHUD reads one wrong, the GM can set what it does with the pen.
- Legendary actions can only be used after another creature's turn.
- A macro played without ArcHUD rolls attacks and their damage. Damage from a save is left to its chat card.
