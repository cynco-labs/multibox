import { type RefObject, useEffect, useRef, useState } from "react";

import { readSky } from "#/lib/sky";

import { INVENTORY, type InventoryItem } from "./inventory";
import type { SceneId, Stage } from "./stage/stage";
import { type Reagent, SPELLS, type SpellId } from "./spells";

const ACTIVE_LINE = 0.55;

function isSceneId(value: string | undefined): value is SceneId {
  return value !== undefined && (value in SPELLS || ["hero", "reagents", "codex", "finale"].includes(value));
}

function readScene(root: HTMLElement) {
  const line = window.innerHeight * ACTIVE_LINE;
  let scene: SceneId = "hero";
  let progress = 0;
  for (const section of root.querySelectorAll<HTMLElement>("[data-scene]")) {
    const { top, height } = section.getBoundingClientRect();
    if (top > line) break;
    if (!isSceneId(section.dataset.scene)) continue;
    scene = section.dataset.scene;
    progress = Math.min(1, Math.max(0, (line - top) / height));
  }
  return { scene, progress };
}

function readRelics(root: HTMLElement) {
  const read = (reagent: Reagent) =>
    INVENTORY[reagent].map(({ name, tile, ink }: InventoryItem) => {
      const svg = root.querySelector(`[data-mark="${name}"] svg`);
      if (!svg) throw new Error(`The page shows no logo for ${name}`);
      return { name, tile, ink, svg: svg.outerHTML };
    });
  return { sandbox: read("sandbox"), model: read("model"), tools: read("tools") };
}

export function useStage(
  rootRef: RefObject<HTMLElement | null>,
  canvasRef: RefObject<HTMLCanvasElement | null>,
) {
  const stageRef = useRef<Stage | null>(null);
  const [scene, setScene] = useState<SceneId>("hero");
  const [spell, setSpell] = useState<SpellId | null>(null);
  const [shown, setShown] = useState<Reagent | null>(null);
  const [ready, setReady] = useState(false);
  const [settled, setSettled] = useState(false);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const next = readScene(root);
      setScene(next.scene);
      stageRef.current?.setScene(next.scene, next.progress);
    };
    const schedule = () => {
      frame ||= requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      cancelAnimationFrame(frame);
    };
  }, [rootRef]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const root = rootRef.current;
    if (!canvas || !root) return;
    let cancelled = false;
    let lost = false;
    let cleanup = () => {};

    const open = async () => {
      const { Stage } = await import("./stage/stage");
      if (cancelled) return;
      const stage = new Stage(canvas, {
        reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
        day: readSky() === "day",
        relics: readRelics(root),
        onSpell: setSpell,
        onRelics: setShown,
      });
      stageRef.current = stage;
      const observer = new ResizeObserver(() => stage.resize());
      observer.observe(canvas.parentElement ?? canvas);
      const onVisibility = () => (document.hidden || lost ? stage.stop() : stage.start());
      const onLost = (event: Event) => {
        event.preventDefault();
        lost = true;
        stage.stop();
        setReady(false);
        setSettled(true);
      };
      document.addEventListener("visibilitychange", onVisibility);
      canvas.addEventListener("webglcontextlost", onLost);
      cleanup = () => {
        observer.disconnect();
        document.removeEventListener("visibilitychange", onVisibility);
        canvas.removeEventListener("webglcontextlost", onLost);
        stageRef.current = null;
        stage.dispose();
      };
      const { scene: current, progress } = readScene(root);
      stage.setScene(current, progress);
      await stage.build();
      if (cancelled || lost) return;
      onVisibility();
      setReady(true);
      setSettled(true);
      await stage.warm();
    };
    open().catch((error: unknown) => {
      if (cancelled) return;
      setSettled(true);
      console.warn("The landing scene could not start.", error);
    });
    return () => {
      cancelled = true;
      cleanup();
    };
  }, [canvasRef, rootRef]);

  return { stageRef, scene, spell, shown, ready, settled };
}
