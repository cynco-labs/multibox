import { type RefObject, useEffect, useRef, useSyncExternalStore } from "react";

import { readSky, type Sky, subscribeToSky } from "#/lib/sky";

import type { Stage } from "./stage/stage";

const FLIP_AFTER = 850;
const SETTLE_AFTER = 1500;

export function useSky(stageRef: RefObject<Stage | null>) {
  const sky = useSyncExternalStore<Sky>(subscribeToSky, readSky, () => "night");
  const shownRef = useRef<Sky | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    const stage = stageRef.current;
    const first = shownRef.current === null;
    shownRef.current = sky;
    stage?.turn(sky === "day");
    if (first || !stage || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      root.dataset.sky = sky;
      return;
    }
    root.dataset.turning = "";
    const flip = window.setTimeout(() => {
      root.dataset.sky = sky;
    }, FLIP_AFTER);
    const settle = window.setTimeout(() => delete root.dataset.turning, SETTLE_AFTER);
    return () => {
      window.clearTimeout(flip);
      window.clearTimeout(settle);
      root.dataset.sky = sky;
      delete root.dataset.turning;
    };
  }, [sky, stageRef]);

  return sky;
}
