import { useRef, useEffect, useImperativeHandle, forwardRef, useMemo } from "react";
import { useThree, useFrame } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { easeTurn, orbit, readTurn, type Turn } from "./turntable.ts";

const FALLBACK_CAM_OFFSET = new THREE.Vector3(0, 1, 4);
const ZOOM_STEP = 0.8;
const MIN_DISTANCE = 0;
const MAX_DISTANCE = 12;
const MIN_HAND_DISTANCE = 0.6; // hand zoom stops before it goes inside the model
// The feel of OrbitControls' rotation, which these replace: a full turn for a drag of the viewer's
// height divided by the speed, trailing off by this share each 60th of a second.
const ROTATE_SPEED = 0.7;
const DAMPING = 0.12;
const STORAGE_KEY_VIEW = "pvc-default-camera-view";

interface SavedView {
  position: [number, number, number];
  target: [number, number, number];
  /** -1 if it was saved upside down */
  up?: number;
}

function loadDefaultView(): SavedView | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_VIEW);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveDefaultView(view: SavedView) {
  localStorage.setItem(STORAGE_KEY_VIEW, JSON.stringify(view));
}

export interface CameraControllerHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  resetView: () => void;
  setAutoRotate: (v: boolean) => void;
  flyTo: (point: [number, number, number]) => void;
  /** Save current camera position/target as the default view */
  saveAsDefault: () => void;
  /** Orbit by hand: turns the facing side of the heart right (yaw) and down (pitch). */
  orbitBy: (yaw: number, pitch: number) => void;
  /** Zoom by a ratio: above 1 moves closer. */
  zoomBy: (ratio: number) => void;
  /** Where the mouse controls have the camera, before head tracking is applied */
  pose: () => { camera: THREE.PerspectiveCamera; target: THREE.Vector3 } | null;
}

interface Props {
  autoRotate: boolean;
  orbitTarget?: [number, number, number];
}

export const CameraController = forwardRef<CameraControllerHandle, Props>(
  function CameraController({ autoRotate, orbitTarget = [0, 0, 0] }, ref) {
    const controlsRef = useRef<any>(null);
    const displayed = useThree((state) => state.camera);
    // Mouse controls drive their own camera, and TrackingRig copies it to the one on
    // screen. That keeps head tracking from feeding back into the controls.
    const camera = useMemo(() => displayed.clone() as THREE.PerspectiveCamera, [displayed]);
    const orbitTargetVec = new THREE.Vector3(...orbitTarget);

    const zoomTarget = useRef<number | null>(null);
    const flyTarget = useRef<Turn | null>(null);
    /** Turning still to be applied from mouse or touch drags, in radians */
    const dragLeft = useRef({ yaw: 0, pitch: 0 });
    const autoRotateRef = useRef(autoRotate);
    /** Target horizontal angle for spin-to — null = no active spin */
    const spinTarget = useRef<number | null>(null);

    // Apply saved default view on mount
    useEffect(() => {
      const saved = loadDefaultView();
      if (saved) {
        camera.position.set(...saved.position);
        camera.up.set(0, saved.up ?? 1, 0);
        if (controlsRef.current) {
          controlsRef.current.target.set(...saved.target);
          controlsRef.current.update();
        }
      }
    }, []);

    useImperativeHandle(ref, () => ({
      orbitBy(yaw: number, pitch: number) {
        const controls = controlsRef.current;
        if (!controls) return;
        flyTarget.current = null;
        spinTarget.current = null;
        orbit(camera, controls.target, yaw, pitch);
        controls.update();
      },
      zoomBy(ratio: number) {
        const controls = controlsRef.current;
        if (!controls) return;
        const from = zoomTarget.current ?? camera.position.distanceTo(controls.target);
        zoomTarget.current = THREE.MathUtils.clamp(from / ratio, MIN_HAND_DISTANCE, MAX_DISTANCE);
      },
      pose() {
        const controls = controlsRef.current;
        return controls ? { camera, target: controls.target } : null;
      },
      zoomIn() {
        const controls = controlsRef.current;
        if (!controls) return;
        const dir = new THREE.Vector3().subVectors(camera.position, controls.target);
        const newDist = Math.max(MIN_DISTANCE, dir.length() - ZOOM_STEP);
        zoomTarget.current = newDist;
      },
      zoomOut() {
        const controls = controlsRef.current;
        if (!controls) return;
        const dir = new THREE.Vector3().subVectors(camera.position, controls.target);
        const newDist = Math.min(MAX_DISTANCE, dir.length() + ZOOM_STEP);
        zoomTarget.current = newDist;
      },
      resetView() {
        const saved = loadDefaultView();
        const home = saved
          ? {
              position: new THREE.Vector3(...saved.position),
              up: new THREE.Vector3(0, saved.up ?? 1, 0),
              target: new THREE.Vector3(...saved.target),
            }
          : {
              position: orbitTargetVec.clone().add(FALLBACK_CAM_OFFSET),
              up: new THREE.Vector3(0, 1, 0),
              target: orbitTargetVec.clone(),
            };
        dragLeft.current = { yaw: 0, pitch: 0 };
        spinTarget.current = null;
        flyTarget.current = readTurn(home, home.target);
      },
      setAutoRotate(v: boolean) {
        if (controlsRef.current) {
          controlsRef.current.autoRotate = v;
        }
      },
      flyTo(point: [number, number, number]) {
        const controls = controlsRef.current;
        if (!controls) return;

        // Just compute the horizontal angle from orbit center to the hotspot
        // and spin the camera to that angle — nothing else changes
        const dx = point[0] - controls.target.x;
        const dz = point[2] - controls.target.z;
        spinTarget.current = Math.atan2(dx, dz);
      },
      saveAsDefault() {
        const controls = controlsRef.current;
        if (!controls) return;
        const pos: [number, number, number] = [camera.position.x, camera.position.y, camera.position.z];
        const tgt: [number, number, number] = [controls.target.x, controls.target.y, controls.target.z];
        saveDefaultView({ position: pos, target: tgt, up: camera.up.y });
      },
    }));

    // Runs after OrbitControls (-1) and before TrackingRig.
    useFrame((_, delta) => {
      const controls = controlsRef.current;
      if (!controls) return;

      if (zoomTarget.current !== null) {
        const dir = new THREE.Vector3().subVectors(camera.position, controls.target);
        const currentDist = dir.length();
        const targetDist = zoomTarget.current;
        const newDist = THREE.MathUtils.lerp(currentDist, targetDist, Math.min(1, delta * 12));

        if (Math.abs(newDist - targetDist) < 0.01) {
          dir.normalize().multiplyScalar(targetDist);
          zoomTarget.current = null;
        } else {
          dir.normalize().multiplyScalar(newDist);
        }
        camera.position.copy(controls.target).add(dir);
        controls.update();
      }

      // Dragging turns the heart, with a little glide after letting go.
      const drag = dragLeft.current;
      if (drag.yaw || drag.pitch) {
        const share = 1 - Math.pow(1 - DAMPING, delta * 60);
        flyTarget.current = null;
        spinTarget.current = null;
        orbit(camera, controls.target, drag.yaw * share, drag.pitch * share);
        const left = 1 - share;
        const done = Math.abs(drag.yaw) + Math.abs(drag.pitch) < 1e-4;
        dragLeft.current = done ? { yaw: 0, pitch: 0 } : { yaw: drag.yaw * left, pitch: drag.pitch * left };
        controls.update();
      }

      // Smooth fly-to (used for resetView)
      if (flyTarget.current) {
        if (easeTurn(camera, controls.target, flyTarget.current, Math.min(1, delta * 5))) flyTarget.current = null;
        controls.update();
      }

      // Spin to face hotspot — only changes horizontal angle, nothing else
      if (spinTarget.current !== null) {
        const offset = new THREE.Vector3().subVectors(camera.position, controls.target);
        const horizDist = Math.sqrt(offset.x * offset.x + offset.z * offset.z);
        const currentAngle = Math.atan2(offset.x, offset.z);
        const targetAngle = spinTarget.current;

        // Shortest path rotation
        let angleDiff = targetAngle - currentAngle;
        while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
        while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;

        if (Math.abs(angleDiff) < 0.005) {
          // Snap to final angle
          offset.x = Math.sin(targetAngle) * horizDist;
          offset.z = Math.cos(targetAngle) * horizDist;
          spinTarget.current = null;
        } else {
          const newAngle = currentAngle + angleDiff * Math.min(1, delta * 5);
          offset.x = Math.sin(newAngle) * horizDist;
          offset.z = Math.cos(newAngle) * horizDist;
        }
        // Y stays exactly the same
        camera.position.copy(controls.target).add(offset);
        controls.update();
      }
    }, -0.5);

    useEffect(() => {
      if (controlsRef.current) {
        controlsRef.current.target.copy(orbitTargetVec);
        controlsRef.current.update();
      }
    }, [orbitTarget[0], orbitTarget[1], orbitTarget[2]]);

    // OrbitControls cannot turn past straight up or down, so dragging to turn is done here.
    // It keeps zooming and panning, on the same element.
    const element = useThree((state) => (state.events.connected as HTMLElement | undefined) ?? state.gl.domElement);
    useEffect(() => {
      const page = element.ownerDocument;
      const pointers = new Set<number>();
      let last: { id: number; x: number; y: number } | null = null;
      const stop = () => {
        last = null;
        if (controlsRef.current) controlsRef.current.autoRotate = autoRotateRef.current;
      };
      const down = (e: PointerEvent) => {
        pointers.add(e.pointerId);
        // A second finger means pinch to zoom; other buttons and modifiers pan.
        if (pointers.size > 1 || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return stop();
        last = { id: e.pointerId, x: e.clientX, y: e.clientY };
        if (controlsRef.current) controlsRef.current.autoRotate = false;
      };
      const move = (e: PointerEvent) => {
        if (last?.id !== e.pointerId) return;
        const scale = (2 * Math.PI * ROTATE_SPEED) / element.clientHeight;
        dragLeft.current = {
          yaw: dragLeft.current.yaw + (e.clientX - last.x) * scale,
          pitch: dragLeft.current.pitch + (e.clientY - last.y) * scale,
        };
        last = { id: e.pointerId, x: e.clientX, y: e.clientY };
      };
      const up = (e: PointerEvent) => {
        pointers.delete(e.pointerId);
        if (last?.id === e.pointerId) stop();
      };
      element.addEventListener("pointerdown", down);
      page.addEventListener("pointermove", move);
      page.addEventListener("pointerup", up);
      page.addEventListener("pointercancel", up);
      return () => {
        element.removeEventListener("pointerdown", down);
        page.removeEventListener("pointermove", move);
        page.removeEventListener("pointerup", up);
        page.removeEventListener("pointercancel", up);
      };
    }, [element]);

    useEffect(() => {
      autoRotateRef.current = autoRotate;
      if (controlsRef.current) {
        controlsRef.current.autoRotate = autoRotate;
        controlsRef.current.autoRotateSpeed = 1.0;
      }
    }, [autoRotate]);

    return (
      <OrbitControls
        ref={controlsRef}
        camera={camera}
        enablePan={true}
        enableZoom={true}
        enableRotate={false}
        minDistance={MIN_DISTANCE}
        maxDistance={MAX_DISTANCE}
        target={orbitTarget}
        enableDamping={true}
        dampingFactor={0.12}
        panSpeed={0.7}
        zoomSpeed={0.35}
      />
    );
  }
);
