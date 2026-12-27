import { type RefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { TrackingSession } from "../tracking/session.ts";
import { addHandMove, applyHeadView, rollView, shiftView, stepHandMotion, type HandMotion } from "../tracking/view.ts";
import type { CameraControllerHandle } from "./CameraController";

interface Props {
  session: TrackingSession;
  cameraRef: RefObject<CameraControllerHandle | null>;
  motionRef: RefObject<HandMotion>;
}

/** Each frame: applies hand moves, then puts the displayed camera where the controls and your head say. */
export function TrackingRig({ session, cameraRef, motionRef }: Props) {
  const camera = useThree((state) => state.camera) as THREE.PerspectiveCamera;

  // Runs after CameraController and before everything that reads the camera.
  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1);
    const { head, restDistance, move } = session.tick(performance.now() / 1000, dt);
    const controls = cameraRef.current;
    if (!controls) return;

    const motion = motionRef.current;
    if (move) {
      addHandMove(motion, move);
      if (move.zoom !== 1) controls.zoomBy(move.zoom);
    }
    const { yaw, pitch } = stepHandMotion(motion, dt);
    if (Math.abs(yaw) + Math.abs(pitch) > 1e-5) controls.orbitBy(yaw, pitch);

    const pose = controls.pose();
    if (!pose) return;
    camera.position.copy(pose.camera.position);
    camera.quaternion.copy(pose.camera.quaternion);
    camera.updateMatrixWorld();
    // Start each frame from the plain projection: head tracking and the shift both alter it.
    camera.updateProjectionMatrix();
    if (Math.hypot(head.x, head.y, head.z) > 0.01) {
      applyHeadView(camera, head, restDistance, camera.position.distanceTo(pose.target));
    }
    rollView(camera, pose.target, motion.shown.roll);
    shiftView(camera, motion.shown.x, motion.shown.y);
  }, -0.25);

  return null;
}
