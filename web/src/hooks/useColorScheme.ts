import { useSyncExternalStore } from "react";

const query = "(prefers-color-scheme: dark)";
const storageKey = "hexmap-theme";
const root = document.documentElement;

// Applied at import, before the first paint: a saved choice beats the system.
try {
  const saved = localStorage.getItem(storageKey);
  if (saved === "light" || saved === "dark") root.dataset.theme = saved;
} catch {
  /* storage blocked: follow the system */
}

function subscribe(onChange: () => void): () => void {
  const media = window.matchMedia(query);
  media.addEventListener("change", onChange);
  const observer = new MutationObserver(onChange);
  observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  return () => {
    media.removeEventListener("change", onChange);
    observer.disconnect();
  };
}

function current(): "dark" | "light" {
  const forced = root.dataset.theme;
  if (forced === "light" || forced === "dark") return forced;
  return window.matchMedia(query).matches ? "dark" : "light";
}

/** Canvas renderers resolve CSS colors once per draw: they redraw on a
 * theme change through this. */
export function useColorScheme(): "dark" | "light" {
  return useSyncExternalStore(subscribe, current);
}

export function toggleColorScheme(): void {
  const next = current() === "dark" ? "light" : "dark";
  root.dataset.theme = next;
  try {
    localStorage.setItem(storageKey, next);
  } catch {
    /* not persisted */
  }
}
