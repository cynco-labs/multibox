export type Sky = "day" | "night";

const STORAGE_KEY = "theme";
const LIGHT_QUERY = "(prefers-color-scheme: light)";

export const skyScript = `(function(){var t=null;try{t=localStorage.getItem(${JSON.stringify(STORAGE_KEY)})}catch(_){}document.documentElement.dataset.sky=t==="light"||t!=="dark"&&matchMedia(${JSON.stringify(LIGHT_QUERY)}).matches?"day":"night"})()`;

const listeners = new Set<() => void>();
let picked: Sky | null = null;

function storedTheme() {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function readSky(): Sky {
  if (picked) return picked;
  const theme = storedTheme();
  if (theme === "light") return "day";
  if (theme === "dark") return "night";
  return window.matchMedia(LIGHT_QUERY).matches ? "day" : "night";
}

export function subscribeToSky(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== STORAGE_KEY) return;
    picked = null;
    listener();
  };
  const query = window.matchMedia(LIGHT_QUERY);
  listeners.add(listener);
  window.addEventListener("storage", onStorage);
  query.addEventListener("change", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
    query.removeEventListener("change", listener);
    if (listeners.size === 0) picked = null;
  };
}

export function pickSky(sky: Sky) {
  picked = sky;
  try {
    window.localStorage.setItem(STORAGE_KEY, sky === "day" ? "light" : "dark");
  } catch {}
  for (const listener of listeners) listener();
}
