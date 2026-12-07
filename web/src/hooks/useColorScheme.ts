import { useSyncExternalStore } from "react";

const query = "(prefers-color-scheme: dark)";

function subscribe(onChange: () => void): () => void {
  const media = window.matchMedia(query);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

/** Canvas renderers resolve CSS colors once per draw: they redraw on a
 * theme change through this. */
export function useColorScheme(): "dark" | "light" {
  return useSyncExternalStore(subscribe, () => (window.matchMedia(query).matches ? "dark" : "light"));
}
