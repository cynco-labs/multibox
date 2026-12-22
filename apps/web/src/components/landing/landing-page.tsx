import { type CSSProperties, type ReactNode, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import { KaelWordmark } from "#/components/icons/kael-logo";
import { pickSky, type Sky } from "#/lib/sky";

import { INVENTORY } from "./inventory";
import { complete, equip, itemFor, type LastPicked, type Loadout, nextChoice, NOTHING_PICKED, recipeOf } from "./loadout";
import { createSound, type Sound } from "./sound";
import { KEY_FOR_REAGENT, REAGENT_KEYS, RecipePips, SpellConsole } from "./spell-console";
import { type Reagent, SPELL_IDS, SPELLS, type SpellId, spellFor } from "./spells";
import { useSky } from "./use-sky";
import { useStage } from "./use-stage";

const signInHref = "/api/auth/sign-in?returnTo=%2Fdashboard";

function landingSrcSet(name: string, widths: number[]) {
  return widths.map((width) => `/images/landing/${name}-${width}.avif ${width}w`).join(", ");
}

function SkyToggle({ sky }: { sky: Sky }) {
  const day = sky === "day";
  return (
    <button type="button" className="lp-sky" onClick={() => pickSky(day ? "night" : "day")} aria-label={day ? "Switch to night" : "Switch to day"}>
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges" fill="currentColor" aria-hidden="true">
        {day ? (
          <path d="M6 1h4v1H8v1H7v1H6v4h1v1h1v1h4V9h1V8h1v3h-1v1h-1v1h-1v1H6v-1H4v-1H3v-1H2V5h1V4h1V3h1V2h1z" />
        ) : (
          <path d="M7 0h2v2H7zM7 14h2v2H7zM0 7h2v2H0zM14 7h2v2h-2zM2 2h2v2H2zM12 2h2v2h-2zM2 12h2v2H2zM12 12h2v2h-2zM6 4h4v1h1v1h1v4h-1v1h-1v1H6v-1H5v-1H4V6h1V5h1z" />
        )}
      </svg>
    </button>
  );
}

function Header({ sky }: { sky: Sky }) {
  return (
    <header className="lp-header">
      <a href="#top" className="lp-wordmark" aria-label="Kael home">
        <img className="lp-by-night" src="/brand/hooded/favicon.svg" alt="" width={32} height={32} />
        <img className="lp-by-day" src="/brand/white-hair/favicon.svg" alt="" width={32} height={32} />
        <KaelWordmark className="lp-wordmark-text" />
      </a>
      <nav className="lp-nav" aria-label="Primary">
        <a href="#how">How it works</a>
        <a href="#spells">Spells</a>
        <a href={signInHref}>Sign in</a>
      </nav>
      <SkyToggle sky={sky} />
      <a href={signInHref} className="lp-btn lp-btn-sm">
        Start<span className="lp-btn-rest">&nbsp;with a repo</span>
      </a>
    </header>
  );
}

function Hero() {
  return (
    <section className="lp-hero" data-scene="hero">
      <h1 className="lp-h1">
        <span>Invoke an agent.</span> <span>Close the laptop.</span>
      </h1>
      <p className="lp-lede">
        Kael is a coding agent that runs on its own cloud computer. Describe a change, walk away, and come back to a pull request.
      </p>
      <div className="lp-ctas">
        <a href={signInHref} className="lp-btn">
          Start with a repo
        </a>
        <p className="lp-hint">
          <span className="lp-hint-keys">
            Or press <kbd>Q</kbd> <kbd>W</kbd> <kbd>E</kbd>, then <kbd>R</kbd>
          </span>
          <span className="lp-hint-touch">Or tap Q, W and E below, then the spell</span>
        </p>
      </div>
    </section>
  );
}

function SpellName({ name }: { name: string }) {
  let index = 0;
  return (
    <h2 className="lp-spell-name" aria-label={name}>
      {name.split(" ").map((word) => (
        <span key={word} className="lp-word" aria-hidden="true">
          {Array.from(word).map((letter) => {
            const i = index++;
            return (
              <span key={i} className="lp-letter" style={{ "--i": i } as CSSProperties}>
                {letter}
              </span>
            );
          })}
        </span>
      ))}
    </h2>
  );
}

function Chapter({
  spell,
  live,
  side,
  id,
  title,
  children,
  evidence,
}: {
  spell: SpellId;
  live: boolean;
  side: "left" | "right" | "center";
  id?: string;
  title: string;
  children: ReactNode;
  evidence: ReactNode;
}) {
  const { name, recipe } = SPELLS[spell];
  return (
    <section id={id} className={`lp-chapter lp-chapter-${side}`} data-scene={spell} data-live={live || undefined}>
      <div className="lp-chapter-pin">
        <div className="lp-chapter-text">
          <p className="lp-recipe" aria-hidden="true">
            <RecipePips recipe={recipe} />
            {recipe.map((reagent) => KEY_FOR_REAGENT[reagent]).join(" ")}
          </p>
          <SpellName name={name} />
          <h3 className="lp-h3">{title}</h3>
          <div className="lp-body">{children}</div>
        </div>
        <div className="lp-evidence">{evidence}</div>
      </div>
    </section>
  );
}

function Machine() {
  return (
    <dl className="lp-panel lp-facts">
      <div>
        <dt>Repo</dt>
        <dd>cloned</dd>
      </div>
      <div>
        <dt>Machine</dt>
        <dd>its own, in the cloud</dd>
      </div>
      <div>
        <dt>Branch</dt>
        <dd>its own, off main</dd>
      </div>
      <div>
        <dt>Your laptop</dt>
        <dd>free to close</dd>
      </div>
    </dl>
  );
}

function Snapshot() {
  return (
    <div className="lp-panel lp-code">
      <p className="lp-code-file">.multibox/setup.sh</p>
      <pre>
        <code>pnpm install --frozen-lockfile</code>
      </pre>
      <ol className="lp-track">
        <li>Setup runs</li>
        <li>Machine saved</li>
        <li>Next thread starts here</li>
      </ol>
    </div>
  );
}

function Wall() {
  return (
    <div className="lp-panel lp-wall">
      <div>
        <h4>Outside</h4>
        <ul>
          <li>Your API key</li>
          <li>The call to the model</li>
        </ul>
      </div>
      <div>
        <h4>Inside the machine</h4>
        <ul>
          <li>Your code</li>
          <li>Shell, tests, browser</li>
        </ul>
      </div>
    </div>
  );
}

function Crew() {
  return (
    <ul className="lp-panel lp-crew">
      <li className="lp-crew-pilot">
        <span>Release captain</span>
        <span>Pilot</span>
      </li>
      <li>
        <span>Cut the 4.2 release notes</span>
        <span>working</span>
      </li>
      <li>
        <span>Bump the build number</span>
        <span>✓ PR ready</span>
      </li>
      <li>
        <span>Fix flaky checkout test</span>
        <span>working</span>
      </li>
    </ul>
  );
}

function Checks() {
  return (
    <ul className="lp-panel lp-checks" aria-label="Example checks, all passing after the agent's fixes">
      {["lint", "types", "unit tests", "checkout e2e"].map((check, i) => (
        <li key={check} style={{ "--i": i } as CSSProperties}>
          <span>{check}</span>
          <span className="lp-check-state" aria-hidden="true">
            <span>✕ failing</span>
            <span>✓ passing</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Phone() {
  return (
    <div className="lp-phone">
      <picture>
        <source type="image/avif" srcSet={landingSrcSet("app-phone", [585, 780])} sizes="260px" />
        <img
          src="/images/landing/app-phone.webp"
          alt="The finished thread on a phone, saying the tests pass and pull request 214 is open."
          width={780}
          height={1688}
          loading="lazy"
        />
      </picture>
    </div>
  );
}

function PullRequest() {
  return (
    <div className="lp-window">
      <picture>
        <source type="image/avif" srcSet={landingSrcSet("app-thread", [1200, 1920, 2400])} sizes="(max-width: 800px) 94vw, 1120px" />
        <img
          src="/images/landing/app-thread.webp"
          alt="A Kael thread. The agent has rate limited an upload endpoint, tested it and opened pull request 214. The diff is open beside the conversation."
          width={2400}
          height={1500}
          loading="lazy"
        />
      </picture>
    </div>
  );
}

function Chapters({ scene }: { scene: string }) {
  return (
    <>
      <Chapter spell="tornado" live={scene === "tornado"} side="left" id="how" title="Your repo, lifted off your laptop." evidence={<Machine />}>
        <p>Every thread gets its own cloud machine and its own branch. Kael clones your code there and starts work.</p>
      </Chapter>
      <Chapter spell="cold-snap" live={scene === "cold-snap"} side="right" title="Set up once. Keep it frozen." evidence={<Snapshot />}>
        <p>Your setup script runs, then Kael saves the machine as a snapshot. Later threads start from it instead of installing again.</p>
      </Chapter>
      <Chapter spell="ice-wall" live={scene === "ice-wall"} side="left" title="Your key stays on this side." evidence={<Wall />}>
        <p>You bring your own API key, and it never enters the machine where the code runs.</p>
        <p className="lp-note">Amp is the one exception. It signs in from inside the machine.</p>
      </Chapter>
      <Chapter
        spell="forge-spirits"
        live={scene === "forge-spirits"}
        side="right"
        title="Small helpers, separate jobs."
        evidence={<Crew />}
      >
        <p>
          A thread can hand work to subagents that run beside it. Or make one thread the Pilot: it starts other threads, reviews their work
          and tells you only what needs you.
        </p>
      </Chapter>
      <Chapter spell="meteor" live={scene === "meteor"} side="left" title="It rolls on until CI is green." evidence={<Checks />}>
        <p>Opening the pull request isn’t the end. Kael keeps going through failing checks, review comments and merge conflicts.</p>
      </Chapter>
      <Chapter spell="sun-strike" live={scene === "sun-strike"} side="right" title="Call it down from anywhere." evidence={<Phone />}>
        <p>Your phone has the same live threads. Start one from the bus, then check on it from the beach.</p>
      </Chapter>
      <Chapter
        spell="deafening-blast"
        live={scene === "deafening-blast"}
        side="center"
        title="Then the pull request lands."
        evidence={<PullRequest />}
      >
        <p>Model, sandbox and tools, all at once. The pull request is opened as you, with the diff beside the conversation.</p>
      </Chapter>
    </>
  );
}

const COLUMNS: ReadonlyArray<{ reagent: Reagent; title: string; text: string }> = [
  { reagent: "sandbox", title: "Any sandbox", text: "The cloud machine each thread runs on." },
  {
    reagent: "model",
    title: "Any model",
    text: "Kael’s own agent or the one you already use, on your Anthropic, OpenAI, Google, xAI or OpenRouter key.",
  },
  { reagent: "tools", title: "Real tools", text: "What Kael’s agent works with." },
];

function Reagents() {
  return (
    <section className="lp-reagents" data-scene="reagents">
      <h2 className="lp-h1">Three things go in. A pull request comes out.</h2>
      <div className="lp-reagent-grid">
        {COLUMNS.map(({ reagent, title, text }) => (
          <div key={reagent} className={`lp-reagent lp-reagent-${reagent}`}>
            <h3 className="lp-h3">{title}</h3>
            <p>{text}</p>
            <ul>
              {INVENTORY[reagent].map(({ name, Logo }) => (
                <li key={name} data-mark={name}>
                  <Logo className="lp-logo" />
                  {name}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

function Codex({ casting, onCast }: { casting: SpellId | null; onCast: (spell: SpellId) => void }) {
  return (
    <section id="spells" className="lp-codex" data-scene="codex">
      <div className="lp-codex-text">
        <h2 className="lp-h2">Ten spells. Try them all.</h2>
        <p className="lp-body">
          {REAGENT_KEYS.map(({ key, label }) => `${key} for ${label.toLowerCase()}`).join(", ")}. Pick any three, press R, or choose one here.
        </p>
        <ul className="lp-spell-list">
          {SPELL_IDS.map((id) => {
            const { name, recipe, meaning } = SPELLS[id];
            return (
              <li key={id}>
                <button type="button" onClick={() => onCast(id)} data-casting={casting === id || undefined}>
                  <RecipePips recipe={recipe} />
                  <span className="lp-spell-list-name">{name}</span>
                  <span className="lp-spell-list-meaning">{meaning}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

function Finale() {
  return (
    <footer className="lp-finale" data-scene="finale">
      <h2 className="lp-h1">What should it do first?</h2>
      <a href={signInHref} className="lp-btn">
        Start with a repo
      </a>
      <div className="lp-footer-row">
        <p>Runs on your own Anthropic, OpenAI, Google, xAI or OpenRouter key.</p>
        <nav aria-label="Footer">
          <a href="#top">Back to top</a>
          <a href={signInHref}>Sign in</a>
        </nav>
      </div>
    </footer>
  );
}

function useSpellSound(spell: SpellId | null, casts: number) {
  const soundRef = useRef<Sound | null>(null);
  const [enabled, setEnabled] = useState(false);

  useEffect(() => () => soundRef.current?.close(), []);

  useEffect(() => {
    if (enabled && spell) soundRef.current?.play(spell);
  }, [enabled, spell, casts]);

  const toggle = useCallback(() => {
    soundRef.current ??= createSound();
    setEnabled((on) => !on);
  }, []);
  return { enabled, toggle };
}

const DEMO = [
  { act: "sandbox", hold: 3400 },
  { act: "model", hold: 3400 },
  { act: "tools", hold: 3400 },
  { act: "invoke", hold: 8500 },
] as const satisfies readonly { act: Reagent | "invoke"; hold: number }[];
const DEMO_DELAY = 1400;

function useDemo(playing: boolean, act: (step: Reagent | "invoke") => void) {
  const stepRef = useRef(0);
  const play = useEffectEvent(act);
  useEffect(() => {
    if (!playing || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let timer = 0;
    const next = () => {
      const step = DEMO[stepRef.current % DEMO.length]!;
      if (!document.hidden) {
        play(step.act);
        stepRef.current++;
      }
      timer = window.setTimeout(next, step.hold);
    };
    timer = window.setTimeout(next, DEMO_DELAY);
    return () => window.clearTimeout(timer);
  }, [playing]);
}

function isSpell(scene: string): scene is SpellId {
  return scene in SPELLS;
}

export function LandingPage() {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { stageRef, scene, spell, shown, ready } = useStage(rootRef, canvasRef);
  const [chosen, setChosen] = useState<Loadout>([]);
  const [last, setLast] = useState<LastPicked>(NOTHING_PICKED);
  const [visit, setVisit] = useState({ scene, picked: false });
  const [casts, setCasts] = useState(0);
  const [touched, setTouched] = useState(false);
  const [announcement, setAnnouncement] = useState<string | null>(null);
  const sound = useSpellSound(spell, casts);
  const sky = useSky(stageRef);
  if (visit.scene !== scene) setVisit({ scene, picked: false });

  const loadout = useMemo(
    () => (isSpell(scene) && !visit.picked ? equip(SPELLS[scene].recipe, chosen, last) : chosen),
    [chosen, last, scene, visit.picked],
  );
  const full = complete(loadout, last);
  const next = spellFor(recipeOf(full));

  useEffect(() => {
    if (ready) stageRef.current?.equip(loadout);
  }, [loadout, ready, stageRef]);

  const hold = (picks: Loadout) => {
    setChosen(picks);
    setVisit({ scene, picked: true });
  };

  const add = (reagent: Reagent) => {
    const kept = loadout.slice(-2);
    const choice = nextChoice(reagent, kept, last[reagent]);
    const picks = [...kept, choice];
    hold(picks);
    setLast({ ...last, [reagent]: choice.index });
    stageRef.current?.browse(picks);
    return itemFor(choice).name;
  };

  const invoke = (id: SpellId, picks: Loadout) => {
    hold(picks);
    setCasts((count) => count + 1);
    stageRef.current?.equip(picks);
    stageRef.current?.cast(id);
  };

  useDemo(ready && scene === "hero" && !touched, (step) => {
    if (step === "invoke") invoke(next, full);
    else add(step);
  });

  const pick = (reagent: Reagent) => {
    setTouched(true);
    setAnnouncement(`${add(reagent)}, ${reagent}`);
  };

  const castSpell = (id: SpellId, picks: Loadout) => {
    setTouched(true);
    invoke(id, picks);
    const [first, second, third] = picks.map((choice) => itemFor(choice).name);
    setAnnouncement(`${SPELLS[id].name}, with ${first}, ${second} and ${third}. ${SPELLS[id].meaning}`);
  };

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
    const key = event.key.toUpperCase();
    const reagent = REAGENT_KEYS.find((entry) => entry.key === key)?.reagent;
    if (reagent) pick(reagent);
    else if (key === "R") castSpell(next, full);
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div ref={rootRef} id="top" className="lp" data-ready={ready || undefined} data-at={scene}>
      <div className="lp-stage" aria-hidden="true">
        <canvas ref={canvasRef} />
      </div>
      <Header sky={sky} />
      <main className="lp-content">
        <Hero />
        <Chapters scene={scene} />
        <Reagents />
        <Codex casting={spell} onCast={(id) => castSpell(id, equip(SPELLS[id].recipe, loadout, last))} />
      </main>
      <Finale />
      <SpellConsole
        loadout={loadout}
        next={next}
        shown={shown}
        casting={announcement}
        sound={sound.enabled}
        onPick={pick}
        onInvoke={() => castSpell(next, full)}
        onToggleSound={sound.toggle}
      />
    </div>
  );
}
