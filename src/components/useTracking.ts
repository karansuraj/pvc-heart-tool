import { useEffect, useState, useSyncExternalStore } from "react";
import { TrackingSession, type ScreenInfo } from "../tracking/session.ts";
import { safeStorage } from "../tracking/settings.ts";
import { startTracker } from "../tracking/tracker.ts";

// Screens are told apart by resolution and by where they sit on the desktop, so two
// identical monitors keep their own calibrations.
function currentScreen(): ScreenInfo {
  const { width, height } = window.screen;
  const { availLeft = 0, availTop = 0 } = window.screen as Screen & { availLeft?: number; availTop?: number };
  return { name: `${width}×${height} at ${availLeft},${availTop}`, width, height };
}

export function useTracking() {
  const [session] = useState(
    () => new TrackingSession({ storage: safeStorage(() => window.localStorage), screen: currentScreen, startTracker })
  );
  const state = useSyncExternalStore(session.subscribe, session.getState);
  // Release the camera if the viewer goes away.
  useEffect(() => () => session.stop(), [session]);
  return { session, state };
}
