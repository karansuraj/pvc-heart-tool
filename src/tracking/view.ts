// How tracking changes what is drawn. Mouse controls keep their own camera; these
// adjust the displayed one, so both work at once.
import { Spherical, Vector3, type PerspectiveCamera } from 'three';
import { glide } from './geometry.ts';
import type { Vec3 } from './geometry.ts';

const HIGHEST = Math.PI / 12; // hands stop 15 degrees short of looking straight down or up

// Treats the screen as a window onto the orbit target. `head` is how far the eyes have
// moved from where they rest, in cm (right, up, toward the viewer). The camera must
// already be in its resting pose, `targetDistance` from what it is looking at.
export function applyHeadView(
  camera: PerspectiveCamera,
  head: Vec3,
  restDistanceCm: number,
  targetDistance: number,
) {
  // Scaled so that the viewpoint turns by the same angle as the head did.
  const scale = targetDistance / restDistanceCm;
  const x = head.x * scale;
  const y = head.y * scale;
  const z = Math.max(head.z * scale, -0.8 * targetDistance);
  const distance = targetDistance + z;

  // The window: what the resting camera sees at the target's distance.
  const halfHeight = (targetDistance * Math.tan((camera.fov * Math.PI) / 360)) / camera.zoom;
  const halfWidth = halfHeight * camera.aspect;

  camera.translateX(x);
  camera.translateY(y);
  camera.translateZ(z);
  camera.updateMatrixWorld();
  const near = camera.near / distance;
  camera.projectionMatrix.makePerspective(
    (-halfWidth - x) * near,
    (halfWidth - x) * near,
    (halfHeight - y) * near,
    (-halfHeight - y) * near,
    camera.near,
    camera.far,
  );
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}

// One-handed movement orbits the camera the way a mouse drag does: round the upright
// axis, or over and under it. That can never lean the heart sideways, however the hand
// wanders. `yaw` and `pitch` turn the facing side of the heart right and down.
export function orbit(position: Vector3, target: Vector3, yaw: number, pitch: number) {
  const offset = new Spherical().setFromVector3(position.clone().sub(target));
  offset.theta -= yaw;
  // If the mouse has already gone further than hands may, don't snap back.
  const top = Math.min(HIGHEST, offset.phi);
  const bottom = Math.max(Math.PI - HIGHEST, offset.phi);
  offset.phi = Math.min(bottom, Math.max(top, offset.phi - pitch));
  offset.makeSafe();
  position.setFromSpherical(offset).add(target);
}

// Turns a drag as seen on screen into the unrolled directions that orbit() works in.
export function dragForRoll({ yaw, pitch }: { yaw: number; pitch: number }, roll: number) {
  const cos = Math.cos(roll);
  const sin = Math.sin(roll);
  return { yaw: cos * yaw - sin * pitch, pitch: sin * yaw + cos * pitch };
}

// Two-handed steering: turns the whole picture anticlockwise about the line of sight
// through the target. The camera must be looking at, or already offset from, `target`.
export function rollView(camera: PerspectiveCamera, target: Vector3, roll: number) {
  if (!roll) return;
  const sight = new Vector3(0, 0, 1).applyQuaternion(camera.quaternion);
  camera.position.sub(target).applyAxisAngle(sight, -roll).add(target);
  camera.rotateOnWorldAxis(sight, -roll);
  camera.updateMatrixWorld();
}

// Moves the picture across the screen without moving the viewpoint, so the heart still turns
// about its own centre wherever it has been put. x and y go right and up, in screen heights.
// Call after anything else that sets the projection.
export function shiftView(camera: PerspectiveCamera, x: number, y: number) {
  camera.projectionMatrix.elements[8] -= (2 * x) / camera.aspect;
  camera.projectionMatrix.elements[9] -= 2 * y;
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}

/** Turns are radians; x and y are where the picture is shifted to, in screen heights. */
interface Pose {
  yaw: number;
  pitch: number;
  roll: number;
  x: number;
  y: number;
}

// The hands arrive about 30 times a second; what is shown glides toward where they have got to.
export interface HandMotion {
  target: Pose;
  mid: Pose;
  shown: Pose;
}

const FURTHEST = 0.4; // screen heights from the middle, so the heart cannot be pushed out of sight
const within = (value: number) => Math.max(-FURTHEST, Math.min(FURTHEST, value));
const still = (): Pose => ({ yaw: 0, pitch: 0, roll: 0, x: 0, y: 0 });
export const noHandMotion = (): HandMotion => ({ target: still(), mid: still(), shown: still() });

/** Takes in one camera reading's worth of hand movement. */
export function addHandMove(
  { target }: HandMotion,
  move: { yaw: number; pitch: number; roll: number; panX: number; panY: number },
) {
  const drag = dragForRoll(move, target.roll);
  target.yaw += drag.yaw;
  target.pitch += drag.pitch;
  target.roll += move.roll;
  target.x = within(target.x + move.panX);
  target.y = within(target.y + move.panY);
}

/** Moves on by one drawn frame. Returns how far to orbit; `shown` holds the roll and shift. */
export function stepHandMotion({ target, mid, shown }: HandMotion, dtSeconds: number) {
  const before = { ...shown };
  for (const key of ['yaw', 'pitch', 'roll', 'x', 'y'] as const) {
    const next = glide({ mid: mid[key], value: shown[key] }, target[key], dtSeconds, 0.03);
    mid[key] = next.mid;
    shown[key] = next.value;
  }
  return { yaw: shown.yaw - before.yaw, pitch: shown.pitch - before.pitch };
}
