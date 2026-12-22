import { INVENTORY } from "./inventory";
import type { Reagent, Recipe } from "./spells";

export interface Choice {
  readonly reagent: Reagent;
  readonly index: number;
}

export type Loadout = readonly Choice[];

export type LastPicked = Readonly<Record<Reagent, number>>;

export const NOTHING_PICKED: LastPicked = { sandbox: -1, model: -1, tools: -1 };

const FILL_ORDER = ["sandbox", "model", "tools"] as const satisfies readonly Reagent[];

export function sameChoice(a: Choice, b: Choice) {
  return a.reagent === b.reagent && a.index === b.index;
}

export function itemFor({ reagent, index }: Choice) {
  const item = INVENTORY[reagent][index];
  if (!item) throw new Error(`No ${reagent} number ${index}`);
  return item;
}

export function nextChoice(reagent: Reagent, taken: Loadout, last: number): Choice {
  const count = INVENTORY[reagent].length;
  for (let step = 1; step <= count; step++) {
    const choice = { reagent, index: (last + step) % count };
    if (!taken.some((other) => sameChoice(other, choice))) return choice;
  }
  throw new Error(`Every ${reagent} is taken`);
}

export function equip(recipe: readonly Reagent[], owned: Loadout, last: LastPicked): Loadout {
  const held = owned.map(({ reagent }) => reagent);
  if (held.toSorted().join() === recipe.toSorted().join()) return owned;
  const result: Choice[] = [];
  for (const reagent of recipe) {
    const mine = owned.find((choice) => choice.reagent === reagent && !result.some((other) => sameChoice(other, choice)));
    result.push(mine ?? nextChoice(reagent, result, Math.max(last[reagent], 0) - 1));
  }
  return result;
}

export function complete(loadout: Loadout, last: LastPicked): Loadout {
  const have = loadout.map(({ reagent }) => reagent);
  const missing = FILL_ORDER.filter((reagent) => !have.includes(reagent));
  return equip([...have, ...missing].slice(0, 3), loadout, last);
}

export function recipeOf(loadout: Loadout): Recipe {
  const [first, second, third] = loadout;
  if (!first || !second || !third) throw new Error("A spell takes three choices");
  return [first.reagent, second.reagent, third.reagent];
}
