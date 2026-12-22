// @vitest-environment jsdom
// @vitest-environment-options { "runScripts": "dangerously" }

import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { pickSky, readSky, skyScript, subscribeToSky } from "./sky";

let prefersLight = false;
let systemChanged = () => {};
let unsubscribe = () => {};
const heard = vi.fn();

beforeEach(() => {
  prefersLight = false;
  heard.mockClear();
  window.localStorage.clear();
  vi.stubGlobal("matchMedia", () => ({
    matches: prefersLight,
    addEventListener: (_: string, listener: () => void) => {
      systemChanged = listener;
    },
    removeEventListener: () => {},
  }));
  unsubscribe = subscribeToSky(heard);
});

afterEach(() => {
  unsubscribe();
  vi.unstubAllGlobals();
});

test("follows the system until the visitor has a theme", () => {
  expect(readSky()).toBe("night");
  prefersLight = true;
  systemChanged();
  expect(heard).toHaveBeenCalledOnce();
  expect(readSky()).toBe("day");
  window.localStorage.setItem("theme", "system");
  expect(readSky()).toBe("day");
  window.localStorage.setItem("theme", "dark");
  expect(readSky()).toBe("night");
});

test("saves the visitor's pick as the app's theme", () => {
  pickSky("day");
  expect(readSky()).toBe("day");
  expect(window.localStorage.getItem("theme")).toBe("light");
  expect(heard).toHaveBeenCalledOnce();
  pickSky("night");
  expect(window.localStorage.getItem("theme")).toBe("dark");
});

test("takes a theme changed in another tab over the pick", () => {
  pickSky("day");
  window.localStorage.setItem("theme", "dark");
  window.dispatchEvent(new StorageEvent("storage", { key: "theme" }));
  expect(readSky()).toBe("night");
});

test.each([
  [null, false],
  [null, true],
  ["system", true],
  ["light", false],
  ["dark", true],
])("agrees with the script that runs before the page paints: %s, system light %s", (theme, light) => {
  prefersLight = light;
  if (theme) window.localStorage.setItem("theme", theme);
  delete document.documentElement.dataset.sky;
  const script = document.createElement("script");
  script.textContent = `window.matchMedia = () => ({ matches: ${light} }); ${skyScript}`;
  document.head.append(script);
  script.remove();
  expect(document.documentElement.dataset.sky).toBe(readSky());
});
