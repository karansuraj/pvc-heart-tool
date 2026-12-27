import { useEffect } from "react";
import { useThree } from "@react-three/fiber";
import { ContactShadows } from "@react-three/drei";
import type { VisualSettingsState } from "./VisualSettings";

/**
 * The heart's shadows, redrawn only when what casts them changes. Each redraw draws the
 * whole model again, and moving the camera does not change them.
 */
export function StaticShadows({ loaded, settings }: { loaded: boolean; settings: VisualSettingsState }) {
  const get = useThree((state) => state.get);

  useEffect(() => {
    const { shadowMap } = get().gl;
    shadowMap.autoUpdate = false;
    return () => {
      shadowMap.autoUpdate = true;
    };
  }, [get]);

  useEffect(() => {
    get().gl.shadowMap.needsUpdate = true;
  }, [get, loaded, settings]);

  // Remounted once the model is in place, so the single frame it draws includes it.
  return <ContactShadows key={String(loaded)} frames={1} position={[0, -1.5, 0]} opacity={0.3} scale={5} blur={2} />;
}
