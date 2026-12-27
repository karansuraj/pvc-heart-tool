// Head position maths for the optional tracking feature. All lengths are centimetres.
//
// Screen frame:  origin at the screen centre, x to the viewer's right, y up,
//                z out of the screen toward the viewer.
// Camera frame:  as seen in the unmirrored image: x right, y down, z away from the lens.

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface CameraPose {
  position: Vec3;
  /** Positive turns the lens toward the viewer's right. */
  yawDeg: number;
  /** Positive tilts the lens up. */
  pitchDeg: number;
}

export interface Picture {
  width: number;
  height: number;
}

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const degrees = (rad: number) => (rad * 180) / Math.PI;

export function screenSizeCm(diagonalInches: number, aspect: number) {
  const height = (diagonalInches * 2.54) / Math.hypot(aspect, 1);
  return { width: height * aspect, height };
}

// eyeA/eyeB are normalised image landmarks. Landmark z uses the same scale as x,
// so including it keeps the distance right when the head turns.
export function headInCamera(
  eyeA: Vec3,
  eyeB: Vec3,
  { width, height, hfovDeg, ipdCm }: Picture & { hfovDeg: number; ipdCm: number },
): Vec3 {
  const focalPx = width / 2 / Math.tan(radians(hfovDeg) / 2);
  const separationPx = Math.hypot(
    (eyeB.x - eyeA.x) * width,
    (eyeB.y - eyeA.y) * height,
    (eyeB.z - eyeA.z) * width,
  );
  const z = (focalPx * ipdCm) / separationPx;
  const u = ((eyeA.x + eyeB.x) / 2 - 0.5) * width;
  const v = ((eyeA.y + eyeB.y) / 2 - 0.5) * height;
  return { x: (u * z) / focalPx, y: (v * z) / focalPx, z };
}

export function cameraToScreen(point: Vec3, { position, yawDeg, pitchDeg }: CameraPose): Vec3 {
  const yaw = radians(yawDeg);
  const pitch = radians(pitchDeg);
  const x = -point.x;
  const y = -point.y;
  const y1 = y * Math.cos(pitch) + point.z * Math.sin(pitch);
  const z1 = -y * Math.sin(pitch) + point.z * Math.cos(pitch);
  return {
    x: position.x + x * Math.cos(yaw) + z1 * Math.sin(yaw),
    y: position.y + y1,
    z: position.z - x * Math.sin(yaw) + z1 * Math.cos(yaw),
  };
}

// One-off calibration with the eyes at a measured spot `eye` (screen frame) while the
// camera sees them at `seen` (computed with the assumed field of view `hfovDeg`).
// With fitFov, the field of view is fitted from the true distance. For a camera that
// is not mounted square on this screen it also solves turn and tilt. Null if the
// numbers cannot fit.
export function calibrate(
  seen: Vec3,
  { position, eye, mounted, hfovDeg, fitFov = true }: {
    position: Vec3;
    eye: Vec3;
    mounted: boolean;
    hfovDeg: number;
    fitFov?: boolean;
  },
) {
  const to = { x: eye.x - position.x, y: eye.y - position.y, z: eye.z - position.z };
  const distance = Math.hypot(to.x, to.y, to.z);
  let depth = seen.z;
  let fitted = hfovDeg;
  if (fitFov) {
    // Only the depth depends on the field of view; sideways values come from eye spacing.
    const depthSquared = distance ** 2 - seen.x ** 2 - seen.y ** 2;
    if (depthSquared <= 0) return null;
    depth = Math.sqrt(depthSquared);
    fitted = degrees(2 * Math.atan((Math.tan(radians(hfovDeg) / 2) * seen.z) / depth));
  }
  if (mounted) return { hfovDeg: fitted, yawDeg: 0, pitchDeg: 0 };

  const range = Math.hypot(seen.x, seen.y, depth);
  const from = { x: -seen.x / range, y: -seen.y / range, z: depth / range };
  const aim = { x: to.x / distance, y: to.y / distance, z: to.z / distance };
  const reach = Math.hypot(aim.x, aim.z);
  if (Math.abs(from.x) > reach) return null;
  const yaw = Math.atan2(aim.x, aim.z) - Math.asin(from.x / reach);
  const z = aim.x * Math.sin(yaw) + aim.z * Math.cos(yaw);
  const pitch = Math.atan2(aim.y, z) - Math.atan2(from.y, from.z);

  return { hfovDeg: fitted, yawDeg: degrees(yaw), pitchDeg: degrees(pitch) };
}

// Frame-rate independent easing toward a target.
export function approach(current: number, target: number, dtSeconds: number, timeConstant: number) {
  return target + (current - target) * Math.exp(-dtSeconds / timeConstant);
}

// Easing in two stages. One stage alone lurches each time one of the 30 camera readings a
// second arrives and slows until the next; the second stage rounds those corners off.
export function glide(
  { mid, value }: { mid: number; value: number },
  target: number,
  dtSeconds: number,
  timeConstant: number,
) {
  const next = approach(mid, target, dtSeconds, timeConstant);
  return { mid: next, value: approach(value, next, dtSeconds, timeConstant) };
}

// Carries motion on for a moment after the face is lost, so the view glides to rest
// instead of stopping dead. Travels at most velocity * timeConstant further.
export function coast(
  { position, velocity }: { position: number; velocity: number },
  dtSeconds: number,
  timeConstant: number,
) {
  const decay = Math.exp(-dtSeconds / timeConstant);
  return { position: position + velocity * timeConstant * (1 - decay), velocity: velocity * decay };
}

// True when the eyes (normalised image positions) are so close to the border that
// part of the face is probably outside the picture.
export function nearFrameEdge(eyeA: { x: number; y: number }, eyeB: { x: number; y: number }, margin = 0.15) {
  const x = (eyeA.x + eyeB.x) / 2;
  const y = (eyeA.y + eyeB.y) / 2;
  return x < margin || x > 1 - margin || y < margin || y > 1 - margin;
}

// One Euro filter: heavy smoothing when still, little lag when moving.
export class OneEuroFilter {
  private minCutoff: number;
  private beta: number;
  private derivativeCutoff: number;
  private value: number | null = null;
  private rate = 0;
  private time = 0;

  constructor({ minCutoff = 1, beta = 0, derivativeCutoff = 1 } = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.derivativeCutoff = derivativeCutoff;
  }

  filter(sample: number, timeSeconds: number): number {
    if (this.value === null) {
      this.value = sample;
      this.rate = 0;
      this.time = timeSeconds;
      return sample;
    }
    const dt = Math.max(timeSeconds - this.time, 1e-3);
    const alpha = (cutoff: number) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));
    this.rate += alpha(this.derivativeCutoff) * ((sample - this.value) / dt - this.rate);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.rate);
    this.value += alpha(cutoff) * (sample - this.value);
    this.time = timeSeconds;
    return this.value;
  }

  reset() {
    this.value = null;
  }
}
