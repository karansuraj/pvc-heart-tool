import { useCallback, useSyncExternalStore } from "react";

/** Phones, and tablets held upright: the heart goes on top with everything else below it. */
export const STACKED = "(max-width: 600px), (orientation: portrait) and (max-width: 1024px)";

/** Phones turned sideways: too short for the desktop layout, so everything sits side by side. */
export const SIDEWAYS = "(orientation: landscape) and (max-height: 500px) and (max-width: 1024px)";

export function useMediaQuery(query: string) {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    [query]
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}
