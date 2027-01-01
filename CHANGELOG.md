# Changelog

Versions are X.Y.Z: Y goes up for new features, Z for bug fixes.

## 0.2.0

### Added
- Ask players for saves, a GM setting on Automation (off by default): when a spell, a feature, Grapple or Shove calls for a save from a player's creature, that player gets a button to roll it in the middle of their screen, with the HUD open or closed. One click rolls it, shows the result, and fills in the card of whoever used it. It works for what's used from sheets and chat cards too, and waits up to 10 minutes.
- Initiative has a Bonus or penalty field, for a number or dice such as +1d4 or -2.
- Use ArcHUD, in Foundry's Configure Settings: each player can turn the whole module off for themselves. It's the same switch as the crossed-swords button.

### Changed
- The exploration bar's Checks menu lists ability checks and saving throws apart, each under its own heading.
- The exploration bar has one place to rest, the Rest menu. The two rest buttons under the portrait are gone.
- Favorites shows what you favorited, or what you used last with Recent. It no longer fills up with attacks you didn't pick. The HUD opens on Attacks until you have a favorite or have used something.
- The exploration bar's party button says why it's greyed out: there's no party yet, or the GM hasn't shared it.

### Fixed
- Conditions show their rules text on their card and in the Conditions list, where a raw link to a compendium page used to be. So do about 400 items, spells and creature features whose text comes from another page.
- What you concentrate on shows the spell's text, and so does an effect that has no text of its own.
- Rules text in the HUD now has everything the sheet's text has: names of rules ("Difficult Terrain", where "DifficultTerrain" stood), DCs of checks, the spell a creature can cast, both ranges of a thrown weapon, two-handed damage, all types of a damage roll, and the text of tables and lists, which ran together.
- A condition that comes with another, such as Incapacitated with Paralyzed, and a creature's condition immunities have their proper names, and Exhaustion no longer shows its level twice. Cover, Dodging, Surprised and Encumbered show their rules.
- The concentration mark on spell cards is a C in a ring again.
- A spell with several targets says "4 creatures or objects", not "4 creature or object".
- After a spell takes your last slot of a level, its card keeps showing the level you cast it at.
- The exploration bar's party button works as soon as the GM makes a party.
- Condition icons have a solid background, so they read on any portrait and on the light panels.
- The buttons on a condition's card stay inside it, End concentration included.
- A save rolled from the sheet with an ability the spell doesn't ask for no longer counts against the spell.

## 0.1.1

### Fixed
- A save rolled without a token could count for every creature of that kind in the area. It counts only for the creature that rolled it.
- A hero's save counts for them when it's rolled while their player is on another scene.
- Saves rolled from the HUD add the save bonus set on the spell or feature, as its chat card does.
- When a creature can pick which save to roll (against Grapple or Shove), advantage and disadvantage count towards its best one.
- A readied attack or spell shows its result when you fire it, and a hit rolls its damage. An area or a save can be resolved from there too.
- Ready is in the Action History, so it can be undone. Undoing a readied action you fired readies it again.
- Two summons of the same kind each get their own cards, with their name on them when you have more than one companion.
- Undoing a companion's Grapple or Shove takes the condition off its target.
- What the GM reveals about a creature reaches the players when the world has a group but no primary party.
- With "Whisper mechanic reveals" on, a reveal from a save or damage goes only to the GM instead of the whole chat.
- With "Players choose what they learn" on, leaving the question by opening something else no longer loses what the Study check earned.
- An area you placed but didn't use comes off the scene when you leave the spell or feature.
- The macro editor lists only actions the macro can run, without companions' actions.
- The reset button on a changed action in the settings has its label back.
- Choices kept for creatures that were deleted are cleared, and what an encounter's damage did is cleared when it ends, so the world's data stays small.

## 0.1.0

ArcHUD for D&D Fifth Edition, from ArcHUD (PF2e) 1.3.2.

### The turn
- An action, a bonus action and a reaction, each its own token on the rail, solid while you have it and hollow once it's used. More than one (Action Surge) shows how many. Legendary creatures get their legendary actions beside them.
- Movement in feet. Moving a token uses it up; standing up takes half your Speed. Moving past it takes Dash for you, as a bonus action if a feature lets you (a world setting; it can only show it instead).
- The Attack action holds every attack Extra Attack gives you. The first attack spends the action, and the rest are paid for: the turn tab shows how many are left, and their cards cost nothing.
- As, on every attack: one of the attacks you have left, Nick, your action, your bonus action or your reaction. The off-hand attack leaves your modifier out of the damage.
- Multiattack holds the attacks its text says, with the ones it can swap and what else it uses. Flurry of Blows, Haste, War Magic, Breath Weapons in place of an attack and Grapple or Shove work the same way.
- Dash, Disengage, Dodge, Help, Hide, Influence, Search, Study, Utilize, Grapple, Shove, Escape a Grapple and Stand Up are in the Actions tab (a world setting).
- Extra attacks that come once a turn (the Cleave mastery, Hunter's Prey, Stalker's Flurry and features like them) are choices beside the attacks you have left.
- More than one reaction for creatures that have it: a hydra's heads, and a reaction on every turn for a marilith.
- Weapons with Loading fire once an action, bonus action or reaction, unless a feature lifts it (Crossbow Expert). Their cards dim and say why, and can still be used.
- A companion that attacks twice (Bestial Fury) gets its second attack.
- One spell slot a turn (2024), or only a cantrip after a bonus action spell (2014): the other spells dim and say why. They can still be cast.
- Undo gives back the action, movement, spell slot, uses, ammunition, conditions and damage.

### The character
- Spell slots by level (Pact Magic apart), spell save DC and attack, every save (Honor and Sanity when your world uses them), Heroic Inspiration on the portrait, and what you're concentrating on.
- At 0 Hit Points: death saves, with the roll on the HUD. Damage at 0 Hit Points counts as failed saves (a world setting).
- Out of combat: ability checks, saves, skills, tools, Short Rest and Long Rest.

### Spells and features
- Pick the slot, the damage type, and what an activity does when it has several. Place the area, roll the damage, and see each target's save and damage side by side.
- Choose how much to spend: Lay on Hands' points, a wand's charges (and the level they cast at), the slot Font of Magic takes or gives back.
- Quickened Spell takes your bonus action, and the next spell you cast goes with it.
- Spells that come from a feature, a wand or a scroll are listed with where they come from. A creature's own, such as Frightful Presence, keep their name.
- A spell with a free casting shows its uses. It can be cast without a slot, and is offered by itself when your slots are gone.
- What other modules add to D&D works too: their own damage types, conditions, weapon and feature types, activity types, and casting methods with their own slots.
- A concentration spell says which one it ends.
- Scorching Ray, Eldritch Blast and the like roll their next attack from the same cast.

### For the GM
- A creature's whole stat block in one panel: attacks, actions, bonus actions, reactions, legendary actions, traits, stats and defenses, with recharges and uses.
- Study shows the party facts about a creature (Challenge Rating, AC, saves, Hit Points, vulnerabilities, resistances, immunities), against DC 10 + its Challenge Rating.
- Change what any action costs, how many attacks it holds and what it includes.

### Themes
- D&D Sheet, Dark, My class and one for each of the 13 classes, or your own.
