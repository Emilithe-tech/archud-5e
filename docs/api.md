# Macros and modules

ArcHUD's functions are on `game.arcHud`.

```js
// Turn ArcHUD on or off, for this user
game.arcHud.toggle();

// Open the settings window
game.arcHud.openConfig();

// Use an action, as its card would
await game.arcHud.executeAction(actor, "std:dodge", { targetToken });

// Play steps, as a macro saved from Action History does
await game.arcHud.runSteps({
  actor: actor.uuid,
  steps: [{ id: "std:dash", name: "Dash", kind: "system-action", selections: {} }]
}, { actor, token });

// GM: put a save button on a player's HUD
game.arcHud.requestSave({ actorUuid: actor.uuid, key: "dex", dc: 15, label: "Fireball" });

// GM: make the party forget what it learned about a creature
await game.arcHud.resetIntel(creature);
```

## Action ids

| Kind | Id |
|---|---|
| Attack | `strike:<itemId>:<activityId>` |
| Unarmed Strike, without the item | `strike:unarmed` |
| Feature or gear | `item:<itemId>` |
| Standard action | `std:<name>`, such as `std:dash` or `std:hide` |
| Spell | `spell:<itemId>` |
| Consumable | `consumable:<itemId>` |
| Macro | `macro:<macroId>` |

A feature, piece of gear or consumable with several activities adds the activity: `item:<itemId>:<activityId>`.

## Adding cards from your module

Register a function that returns cards for an actor. ArcHUD calls it whenever it lists that actor's actions.

```js
game.arcHud.registerHudActionProvider("my-module", actor => [{
  id: "my-module:signal",
  name: "Signal",
  img: "icons/svg/light.svg",
  cost: { type: "bonus", actions: 1 },
  domain: "actions",
  execute: async ({ actor }) => {
    ui.notifications.info(`${actor.name} signals.`);
    return true;
  }
}]);
```

`cost.type` is `action`, `bonus`, `reaction`, `legendary` or `free`. Return `true` from `execute` when it's done. If it returns `false` or nothing, it counts as cancelled and spends nothing.

`registerHudActionProvider` returns a function that removes the provider.
