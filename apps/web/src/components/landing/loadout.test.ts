import { expect, test } from "vite-plus/test";

import { INVENTORY } from "./inventory";
import { complete, equip, type Loadout, nextChoice, NOTHING_PICKED, recipeOf, sameChoice } from "./loadout";
import { type Reagent, SPELL_IDS, SPELLS } from "./spells";

const PICKED: Loadout = [
  { reagent: "sandbox", index: 1 },
  { reagent: "model", index: 0 },
  { reagent: "tools", index: 2 },
];

function distinct(loadout: Loadout) {
  return loadout.every((choice, i) => loadout.findIndex((other) => sameChoice(other, choice)) === i);
}

test("the first press takes the first item, and repeated presses never hold the same item twice", () => {
  for (const reagent of Object.keys(INVENTORY) as Reagent[]) {
    let loadout: Loadout = [];
    let last = -1;
    for (let press = 0; press < 20; press++) {
      const choice = nextChoice(reagent, loadout.slice(-2), last);
      if (press === 0) expect(choice.index).toBe(0);
      loadout = [...loadout.slice(-2), choice];
      last = choice.index;
      expect(distinct(loadout)).toBe(true);
    }
  }
});

test("casting with all three picked keeps exactly those three", () => {
  expect(complete(PICKED, { sandbox: 1, model: 0, tools: 2 })).toEqual(PICKED);
});

test("casting early keeps the picks and fills the empty slots", () => {
  expect(recipeOf(complete([], NOTHING_PICKED))).toEqual(["sandbox", "model", "tools"]);
  const filled = complete(PICKED.slice(1, 2), { ...NOTHING_PICKED, model: 0 });
  expect(filled[0]).toEqual(PICKED[1]);
  expect(filled).toHaveLength(3);
});

test("a spell the visitor already holds keeps their order", () => {
  expect(equip(SPELLS["deafening-blast"].recipe, PICKED, NOTHING_PICKED)).toEqual(PICKED);
});

test("every spell's recipe reuses the visitor's picks and holds three different items", () => {
  for (const id of SPELL_IDS) {
    const { recipe } = SPELLS[id];
    const loadout = equip(recipe, PICKED, { sandbox: 1, model: 0, tools: 2 });
    expect(recipeOf(loadout).toSorted()).toEqual(recipe.toSorted());
    expect(distinct(loadout)).toBe(true);
    for (const mine of PICKED) {
      if (recipe.includes(mine.reagent)) expect(loadout.some((choice) => sameChoice(choice, mine))).toBe(true);
    }
  }
});
