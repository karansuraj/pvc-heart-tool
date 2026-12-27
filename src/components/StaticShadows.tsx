import { useEffect, useState } from "react";
import { useThree } from "@react-three/fiber";
import { ContactShadows } from "@react-three/drei";
import type { VisualSettingsState } from "./VisualSettings";

/**
 * The heart's shadows, redrawn only when what casts them changes. Each redraw draws the
 * whole model again, and moving the camera does not change them.
 */
export function StaticShadows({ loaded, settings }: { loaded: boolean; settings: VisualSettingsState }) {
  const get = useThree((state) => state.get);
  const [restored, setRestored] = useState(0);

  // A browser can drop the graphics context and give it back with the shadows empty.
  useEffect(() => {
    const canvas = get().gl.domElement;
    const redraw = () => {
      get().gl.shadowMap.needsUpdate = true;
      setRestored((n) => n + 1);
    };
    canvas.addEventListener("webglcontextrestored", redraw);
    return () => canvas.removeEventListener("webglcontextrestored", redraw);
  }, [get]);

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

  // Remounted once the model is in place (and after a lost context), so the single frame it
  // draws includes it.
  return <ContactShadows key={`${loaded}-${restored}`} frames={1} position={[0, -1.5, 0]} opacity={0.3} scale={5} blur={2} />;
}
