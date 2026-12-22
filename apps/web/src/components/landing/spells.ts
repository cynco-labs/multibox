export type Reagent = "model" | "sandbox" | "tools";

export const SPELL_IDS = [
  "tornado",
  "cold-snap",
  "ice-wall",
  "forge-spirits",
  "meteor",
  "sun-strike",
  "deafening-blast",
  "ghost-walk",
  "emp",
  "alacrity",
] as const;

export type SpellId = (typeof SPELL_IDS)[number];

export type Recipe = readonly [Reagent, Reagent, Reagent];

export interface SpellInfo {
  readonly name: string;
  readonly recipe: Recipe;
  readonly meaning: string;
}

export const SPELLS: Record<SpellId, SpellInfo> = {
  tornado: {
    name: "Tornado",
    recipe: ["model", "model", "sandbox"],
    meaning: "Lifts your repo onto its own cloud machine and branch.",
  },
  "cold-snap": {
    name: "Cold Snap",
    recipe: ["sandbox", "sandbox", "sandbox"],
    meaning: "Freezes a finished setup so later threads start from it.",
  },
  "ice-wall": {
    name: "Ice Wall",
    recipe: ["sandbox", "sandbox", "tools"],
    meaning: "Keeps your API key outside the machine.",
  },
  "forge-spirits": {
    name: "Forge Spirits",
    recipe: ["tools", "tools", "sandbox"],
    meaning: "Hands work to subagents that run beside the thread.",
  },
  meteor: {
    name: "Meteor",
    recipe: ["tools", "tools", "model"],
    meaning: "Keeps working on the pull request until CI is green.",
  },
  "sun-strike": {
    name: "Sun Strike",
    recipe: ["tools", "tools", "tools"],
    meaning: "Sends work from your phone, wherever you are.",
  },
  "deafening-blast": {
    name: "Deafening Blast",
    recipe: ["model", "sandbox", "tools"],
    meaning: "Opens the pull request, as you.",
  },
  "ghost-walk": {
    name: "Ghost Walk",
    recipe: ["sandbox", "sandbox", "model"],
    meaning: "Close the laptop. The thread carries on without it.",
  },
  emp: {
    name: "EMP",
    recipe: ["model", "model", "model"],
    meaning: "Idle machines pause or stop on their own.",
  },
  alacrity: {
    name: "Alacrity",
    recipe: ["model", "model", "tools"],
    meaning: "Sets how hard the model thinks, thread by thread.",
  },
};

function recipeKey(recipe: readonly Reagent[]) {
  return recipe.toSorted().join("+");
}

const SPELL_BY_RECIPE = new Map(SPELL_IDS.map((id) => [recipeKey(SPELLS[id].recipe), id]));

export function spellFor(recipe: Recipe): SpellId {
  const id = SPELL_BY_RECIPE.get(recipeKey(recipe));
  if (!id) throw new Error(`No spell for ${recipe.join(", ")}`);
  return id;
}
