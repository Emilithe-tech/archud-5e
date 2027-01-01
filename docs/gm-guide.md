# GM guide

Everything here is on the GM's screen only, unless it says players see it.

## Running a creature

Select a creature in the encounter and its **All** tab lists its whole stat block: attacks, actions, bonus actions, reactions, legendary actions, spells, traits, conditions, Intel, notes, stats, defenses and inventory. The search looks through all of it.

![The Adult Red Dragon's stat block](images/gm-creature.webp)

- Pick a row to read it, then use it from the button below.
- With nothing picked, the button suggests the attack with the most damage expected against your target.
- **Multiattack** pays for the attacks its text lists, including the ones it can swap.
- Legendary actions are the crowns. They can be used after another creature's turn.
- An ability with a recharge shows its roll and whether it's ready.

## Damage

A hit waits on the creature it hit until someone applies it. The **Damage Queue** (the heart on the bar) lists every hit waiting in the scene, with **Full**, **Half** and **×2**. The damage goes through the creature's resistances and immunities as usual.

![Two hits waiting in the Damage Queue](images/gm-damage-queue.webp)

For a save, click **Save** beside a creature to roll it. To have players roll their own, turn on **Ask players for saves** in **Automation**: each player whose creature has to save gets a button for it, and the result shows on your card. Players see the DC if D&D's **Challenge Visibility** lets them.

To skip the wait, turn on **Apply damage automatically** in **Automation**. Shield and other reactions are then up to the table.

## What players see

**Information reveal method**, in **Game settings**, decides how players learn about creatures. Allies are always fully visible.

| Method | What players learn, and when |
|---|---|
| **Always hidden** | The name, if its token shows it, the portrait, the conditions and a rough health. |
| **Always shown** | Everything. |
| **Study** | The next fact in your order on a success, and more for beating the DC by 10. This is the default. |
| **GM toggle** | What you reveal on the creature's Intel page. |
| **Mechanic auto reveal** | AC once the party attacks it, a save once it rolls one in the open, and a vulnerability, resistance or immunity once it applies. |

- The Study DC is 10 plus the creature's Challenge Rating.
- **Study reveal order** sets which fact comes first.
- **Display target HP estimates** and **Display target HP bar** show players a rough health, from Unharmed to Near Death, until they learn its Hit Points.
- A creature whose name is hidden shows as Unknown Creature everywhere in ArcHUD.
- Reveals run on the GM's screen, so a GM has to be logged in.

## Intel

A creature's **Intel** page lists each fact with its real value and what the party sees. The switch reveals or hides it. When a creature has several vulnerabilities, resistances or immunities, you can reveal them one at a time. What the party learns is shared by every token of that actor.

**Auto open Intel when clicking an NPC actor**, in **Game settings**, opens it when you select an enemy.

## False information

The mask beside a fact lets you give the party a false value. The players see it as the truth. **Make it true** takes it back.

With **Study**, two settings use it:

- **False information on a bad failure,** for missing the DC by 10 or more. On **Off**, it comes to you: make up a value, write one, or tell them nothing. On **Auto**, ArcHUD makes one up. Either way the player's message looks like a success.
- **Players choose what they learn.** After the check, the player picks the fact they want to know about.

Bad failures waiting for you are in chat and under **Questions** on the bar.

## Changing what an action costs

The pen in an action's composer opens its cost, how many attacks it holds, and what it includes, such as a Dash or an extra action. Change it for one character or for everyone. **Actions** in the settings lists every change, and **Reset** removes one.

Use it for house rules, or when ArcHUD reads a feature differently from your table.

## Actions and movement

These are in **Automation**:

- **Moving a token spends movement,** in feet.
- **Past your movement.** With **Take Dash**, moving farther than your Speed takes Dash. With **Only show it**, ArcHUD shows how far past you are.
- **Count rolls made outside the HUD,** from sheets and chat cards.
- **Death saves from damage,** for characters at 0 HP.

To stop ArcHUD from blocking actions, turn off **Enforce the turn** in **Game settings**. It still counts them.
