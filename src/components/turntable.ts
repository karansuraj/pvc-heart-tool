// Orbiting like a turntable that carries on over the top: past straight down or straight up the
// camera is simply upside down. Round and over are still the only two movements, so the heart
// never leans, however a drag wanders.
import { Spherical, Vector3 } from "three";

interface Camera {
  position: Vector3;
  up: Vector3;
}

/** Radians. `polar` runs from 0 to 2π, measured from straight above; past π the camera is upside down. */
export interface Turn {
  heading: number;
  polar: number;
  radius: number;
  target: Vector3;
}

const FULL = 2 * Math.PI;
const POLE = 1e-3; // the view is undefined exactly on the upright axis, so it is stepped over

const wrap = (angle: number) => ((angle % FULL) + FULL) % FULL;
const shortest = (angle: number) => wrap(angle + Math.PI) - Math.PI;

export function readTurn(camera: Camera, target: Vector3): Turn {
  const { radius, phi, theta } = new Spherical().setFromVector3(camera.position.clone().sub(target));
  const flipped = camera.up.y < 0;
  return {
    heading: wrap(flipped ? theta + Math.PI : theta),
    polar: flipped ? FULL - phi : phi,
    radius,
    target: target.clone(),
  };
}

/** Puts the camera there. It still has to be pointed at the target. */
function place(camera: Camera, turn: Turn) {
  const polar = wrap(turn.polar);
  const flipped = polar > Math.PI;
  camera.position
    .setFromSphericalCoords(turn.radius, flipped ? FULL - polar : polar, flipped ? turn.heading - Math.PI : turn.heading)
    .add(turn.target);
  camera.up.set(0, flipped ? -1 : 1, 0);
}

/** Turns the facing side of the heart right (yaw) and down (pitch), as seen on screen. */
export function orbit(camera: Camera, target: Vector3, yaw: number, pitch: number) {
  const turn = readTurn(camera, target);
  // Upside down, screen right is the other way round the axis.
  turn.heading -= camera.up.y < 0 ? -yaw : yaw;
  turn.polar -= pitch;
  const pole = Math.round(turn.polar / Math.PI) * Math.PI;
  if (Math.abs(turn.polar - pole) < POLE) turn.polar = pole + (pitch > 0 ? -POLE : POLE);
  place(camera, turn);
}

/** Moves a share of the way to `goal`, the short way round. True once there. Moves `target` too. */
export function easeTurn(camera: Camera, target: Vector3, goal: Turn, share: number) {
  const now = readTurn(camera, target);
  const heading = shortest(goal.heading - now.heading);
  const polar = shortest(goal.polar - now.polar);
  const arrived =
    Math.abs(heading) < 0.005 &&
    Math.abs(polar) < 0.005 &&
    Math.abs(goal.radius - now.radius) < 0.01 &&
    target.distanceTo(goal.target) < 0.01;
  if (arrived) {
    target.copy(goal.target);
    place(camera, goal);
    return true;
  }
  target.lerp(goal.target, share);
  place(camera, {
    heading: now.heading + heading * share,
    polar: now.polar + polar * share,
    radius: now.radius + (goal.radius - now.radius) * share,
    target,
  });
  return false;
}
