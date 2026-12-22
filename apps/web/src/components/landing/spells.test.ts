import { expect, test } from "vite-plus/test";

import { type Reagent, SPELL_IDS, SPELLS, spellFor } from "./spells";

const REAGENTS: Reagent[] = ["model", "sandbox", "tools"];

test("every way to pick three reagents casts a spell, in any order", () => {
  const cast = new Set(
    REAGENTS.flatMap((a) => REAGENTS.flatMap((b) => REAGENTS.map((c) => spellFor([a, b, c])))),
  );
  expect([...cast].toSorted()).toEqual([...SPELL_IDS].toSorted());
});

test("each spell's own recipe casts it", () => {
  for (const id of SPELL_IDS) expect(spellFor(SPELLS[id].recipe)).toBe(id);
});
