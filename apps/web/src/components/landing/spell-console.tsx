import type { CSSProperties } from "react";

import { type Choice, itemFor, type Loadout } from "./loadout";
import { type Reagent, type Recipe, type SpellId, SPELLS } from "./spells";

export const REAGENT_KEYS = [
  { reagent: "sandbox", key: "Q", label: "Sandbox" },
  { reagent: "model", key: "W", label: "Model" },
  { reagent: "tools", key: "E", label: "Tools" },
] as const satisfies ReadonlyArray<{ reagent: Reagent; key: string; label: string }>;

export const KEY_FOR_REAGENT: Record<Reagent, string> = { sandbox: "Q", model: "W", tools: "E" };

function Cube({ reagent, className }: { reagent: Reagent; className?: string }) {
  return (
    <svg className={`lp-cube lp-cube-${reagent} ${className ?? ""}`} viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden="true">
      <path className="lp-cube-top" d="M5 0h2v1h2v1h2v1H9v1H7v1H5V4H3V3H1V2h2V1h2z" />
      <path className="lp-cube-left" d="M1 3h2v1h2v1h1v7H5v-1H3v-1H1z" />
      <path className="lp-cube-right" d="M11 3H9v1H7v1H6v7h1v-1h2v-1h2z" />
    </svg>
  );
}

export function RecipePips({ recipe }: { recipe: Recipe }) {
  return (
    <span className="lp-pips" aria-hidden="true">
      {recipe.map((reagent, i) => (
        <Cube key={i} reagent={reagent} />
      ))}
    </span>
  );
}

function Slot({ choice, position }: { choice: Choice; position: number }) {
  const { Logo, name, tile, ink } = itemFor(choice);
  return (
    <span
      className={`lp-slot lp-slot-${choice.reagent}`}
      style={{ "--i": position, "--tile": tile, "--ink": ink } as CSSProperties}
      title={name}
    >
      <Logo />
    </span>
  );
}

export function SpellConsole({
  loadout,
  next,
  shown,
  casting,
  cast,
  sound,
  onPick,
  onInvoke,
  onToggleSound,
}: {
  loadout: Loadout;
  next: SpellId;
  shown: Reagent | null;
  casting: string | null;
  cast: { count: number; seconds: number };
  sound: boolean;
  onPick: (reagent: Reagent) => void;
  onInvoke: () => void;
  onToggleSound: () => void;
}) {
  const { name } = SPELLS[next];
  return (
    <div className="lp-console" role="group" aria-label="Spell console. Pick three inputs, then invoke.">
      <div key={cast.count} className="lp-console-slots" data-cast={cast.seconds > 0 || undefined} aria-hidden="true">
        {[0, 1, 2].map((position) => {
          const choice = loadout[position];
          return choice ? (
            <Slot key={`${choice.reagent}-${choice.index}`} choice={choice} position={position} />
          ) : (
            <span key={position} className="lp-slot" />
          );
        })}
      </div>
      <div className="lp-console-keys">
        {REAGENT_KEYS.map(({ reagent, key, label }) => (
          <button key={reagent} type="button" data-key={key} className={`lp-key lp-key-${reagent}`} data-shown={shown === reagent || undefined} onClick={() => onPick(reagent)} aria-label={`Add ${label.toLowerCase()}`}>
            <kbd>{key}</kbd>
            <span>{label}</span>
          </button>
        ))}
        <button type="button" data-key="R" className="lp-key lp-key-invoke" onClick={onInvoke} aria-label={`Invoke ${name}`}>
          <kbd>R</kbd>
          <span>{name}</span>
          {cast.seconds > 0 && <i key={cast.count} className="lp-key-sweep" style={{ "--seconds": `${cast.seconds}s` } as CSSProperties} aria-hidden="true" />}
        </button>
      </div>
      <button type="button" className="lp-sound" onClick={onToggleSound} aria-pressed={sound} aria-label="Spell sounds">
        <svg viewBox="0 0 16 16" shapeRendering="crispEdges" fill="currentColor" aria-hidden="true">
          <path d="M2 6h2v4H2zM4 5h2v6H4zM6 3h2v10H6z" />
          {sound ? <path d="M10 6h1v4h-1zM12 4h1v8h-1zM14 2h1v12h-1z" /> : <path d="M10 6h1v1h-1zM11 7h1v1h-1zM12 8h1v1h-1zM13 9h1v1h-1zM13 6h1v1h-1zM12 7h1v1h-1zM11 8h1v1h-1zM10 9h1v1h-1z" />}
        </svg>
      </button>
      <span className="lp-visually-hidden" role="status">
        {casting}
      </span>
    </div>
  );
}
