# ArcHUD (5e)

[![Latest release](https://img.shields.io/github/v/release/Emilithe-tech/archud-5e?label=Release&color=5e0000)](https://github.com/Emilithe-tech/archud-5e/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/Emilithe-tech/archud-5e/total?label=Downloads&color=171f69)](https://github.com/Emilithe-tech/archud-5e/releases)
![Foundry VTT 14](https://img.shields.io/badge/Foundry_VTT-14-c9a44c)
![D&D 5e 6](https://img.shields.io/badge/D%26D_5e-6.0%2B-c9a44c)
[![Discord](https://img.shields.io/badge/Discord-ArcVeil_Studios-5865f2)](https://discord.gg/Pvfzdtp8Yq)

ArcHUD started as inspiration from retro MMO interfaces: being able to know what you have as well as your target. It uses the Action HUD designed by ArcVeil Studios and brings it to the Dungeons & Dragons Fifth Edition system on Foundry VTT. Players and GMs can effortlessly use the HUD to plan, undo, and save their combat actions in a fashionable user interface.

![Zanna casts Fireball at three goblins, and each one's save and damage show in the HUD](docs/images/fireball.gif)

## Install

1. On Foundry's setup screen, open **Add-on Modules** and click **Install Module**.
2. Paste this into the **Manifest URL** box and click **Install**:

   ```
   https://github.com/Emilithe-tech/archud-5e/releases/latest/download/module.json
   ```

3. Open your world, go to **Game Settings**, then **Manage Modules**, and turn on **ArcHUD (5e)**.
4. If you use another action HUD, turn it off so the two don't cover each other.

ArcHUD needs Foundry VTT 14 and the D&D 5e system 6.0 or later. It was last tested on Foundry 14.371 with D&D 5e 6.1.2. It doesn't need any other module.

## Your first fight

1. Select your token. The HUD opens when the encounter starts.
2. Target an enemy.
3. Pick a card, then press **Attack**, **Cast** or **Use**. The number keys use the first ten cards.
4. Changed your mind? Open **Action History** (the clock) and press **Undo**.
5. Press **End turn**.

A crossed-swords button in the Token controls turns ArcHUD on and off, just for you. Right-click it for the settings, or open them from Foundry's **Configure Settings**.

## What it does

### Attacks and spells

Every attack, spell, feature and item your character has is a card. A card opens with its choices: the ammunition, the damage type, the spell slot, or how many points of Lay on Hands to spend. An attack that hits rolls its damage right away.

![Randal's Greatsword, open on a hit for 9 damage, with buttons to apply the damage in full, half or double](docs/images/attack.webp)

Area spells are placed on the map, and each creature inside shows its save and its damage. With four targets or more, they become a list.

![Fireball on five goblins, each with its save, its damage and a button to apply it](docs/images/many-targets.webp)

### Your turn, counted

The bar at the bottom shows your action, your bonus action and your reaction, and how many feet you can still move. Your first attack spends the action, and the attacks you get from Extra Attack are already paid for. Multiattack and Flurry of Blows hold their attacks the same way.

![Randal has moved 15 feet and has one of his two attacks left, with his bonus action and reaction still unused](docs/images/turn.webp)

Moving your token uses up your Speed, and standing up takes half of it. Going past your Speed takes Dash for you, as a bonus action if you have a feature like Cunning Action.

Some rules get a warning instead of a block: a second spell slot in one turn, or a second shot from a Loading weapon. The card dims and says why, and you can still use it.

### Plan, undo and save

Add actions to a plan while you wait, then run the whole plan on your turn.

![A plan of two attacks and Second Wind, with the Run plan button](docs/images/plan.webp)

Action History lists everything you did this turn. Undo gives back the action, the movement, the damage and the spell slot. Tick some rows to save them as a macro, which goes on your hotbar like any other.

![Action History with a move, two attacks and Second Wind, each with its Undo button](docs/images/history.webp)

### Incoming damage

When something hits you, the hit waits on your portrait. Open it to take the damage in full, half or double.

![A hit on Randal with Full, Half and Double](docs/images/incoming-damage.webp)

### Study

Players see what the party has learned about a creature, and a rough idea of its health. The Study action rolls against 10 plus the creature's Challenge Rating, and a success fills in the next fact on the target. The GM picks the order, how much you learn for beating the DC by 10, and what happens when you miss it by 10. There are four other ways to reveal a creature, including showing everything.

![A Study check of 30 fills in the Young Red Dragon's AC and its immunity to fire](docs/images/study.webp)

### Death saves

At 0 HP, your death saves take the place of your saving throws. Damage you take while you're down counts as a failed save, or two from a critical hit.

![Randal at 0 HP with one death save made](docs/images/dying.webp)

### Companions

Beasts, familiars and summoned creatures get their own HUD on their master's turn. If one waits for your command, commanding it takes your bonus action and lets it act.

### Out of combat

A smaller bar has your ability checks, saves, skills, tools and rests.

<img src="docs/images/exploration.webp" width="560" alt="The exploration bar's list of skills, with proficiency and expertise marked">

### For the GM

ArcHUD allows you to see everything you need in battle without having to juggle multiple actor sheets, as well as having integrated automation for conditions and Study.

A creature's whole stat block is a searchable list you can attack and use abilities from, with its legendary actions, recharges and uses. ArcHUD suggests the attack with the most expected damage.

![The Adult Red Dragon's actions, with Rend suggested](docs/images/gm-creature.webp)

Hits on your creatures wait in one Damage Queue, and Intel shows what the party has learned about each creature, including any false information you gave them.

### Themes

There are 13 class themes, a dark one and the D&D sheet's own colors. You can also build your own, down to each tab and button, and share it as a code.

![The HUD in four class themes](docs/images/themes.webp)

## Guides

| Page | What's in it |
|---|---|
| [Player guide](docs/guide.md) | Every part of the HUD, the composer, plans, macros and companions |
| [GM guide](docs/gm-guide.md) | Creatures, what players see, false information, and damage |
| [Settings and hotkeys](docs/settings.md) | Every setting, where it is, and what it starts as |
| [Macros and modules](docs/api.md) | Calling ArcHUD from a macro or your own module |
| [Changelog](CHANGELOG.md) | What changed in each version |

## Common questions

**Which rules does it use, 2014 or 2024?** Both. It follows the **Rules Version** you picked in the D&D 5e system's settings.

**Does it work with my books and homebrew?** It works with anything made with the D&D 5e system's own items, so there's no list of supported books. Every hero, monster, spell, feature and item in SRD 5.1 and SRD 5.2 has been run through it. The paid books haven't been, so if something from one looks wrong, please report it.

**An action costs the wrong thing.** The GM can change what any action costs, how many attacks it holds and what it includes, with the pen in its composer.

**The HUD doesn't open.** Check that the crossed-swords button in the Token controls is lit, that an encounter is running, and that you own the token you selected.

**My players can't see a creature's AC or saves.** That's the default: they learn them with Study. The GM can change it in the ArcHUD settings, under **Game settings**, with **Information reveal method**.

**It won't let me act when it isn't my turn.** The GM can turn off **Enforce the turn** in **Game settings**. ArcHUD still counts actions but stops blocking them.

**Does it change my rolls?** No. Every roll goes through the D&D 5e system's own attacks, damage, saves and chat cards.

**Where did Foundry's hotbar go?** ArcHUD covers it in combat. Your hotbar macros are on the **Macros** tab, and turning ArcHUD off brings the hotbar back.

## Help and bug reports

Report a bug on [GitHub Issues](https://github.com/Emilithe-tech/archud-5e/issues), or ask in the [ArcVeil Studios Discord](https://discord.gg/Pvfzdtp8Yq). It helps to know:

- your ArcHUD, D&D 5e and Foundry versions
- what you clicked, and what happened
- the name of the spell, feature or item, and the book it's from
- whether it still happens with your other modules off
- any red text in the browser console (F12)

## License

Copyright © 2026 Emilithe (ArcVeil Studios). ArcHUD is free software under the [GNU General Public License](LICENSE), version 3 or any later version.

The pictures show heroes and creatures that come with the D&D 5e system for Foundry VTT. Their token art is by [Forgotten Adventures](https://www.forgotten-adventures.net/), and the item icons come with Foundry VTT. That art isn't part of ArcHUD.

The pictures include material from the System Reference Document 5.2 by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd and licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/legalcode). ArcHUD comes with no D&D content of its own, and it isn't made or endorsed by Wizards of the Coast.
