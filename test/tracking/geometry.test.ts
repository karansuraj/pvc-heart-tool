import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  screenSizeCm,
  headInCamera,
  cameraToScreen,
  calibrate,
  approach,
  coast,
  nearFrameEdge,
  OneEuroFilter, glide } from '../../src/tracking/geometry.ts';

const close = (actual, expected, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${expected}, got ${actual}`);
const closePoint = (actual, expected, tolerance = 1e-6) => {
  for (const axis of ['x', 'y', 'z']) close(actual[axis], expected[axis], tolerance);
};

test('screenSizeCm turns a diagonal and aspect ratio into width and height', () => {
  const size = screenSizeCm(27, 16 / 9);
  close(size.width, 59.77, 0.01);
  close(size.height, 33.62, 0.01);
});

// A 1000x500 image with a 90 degree horizontal field of view has a focal length of 500 px.
const image = { width: 1000, height: 500, hfovDeg: 90 };

test('headInCamera places eyes in the image centre straight ahead at the pinhole distance', () => {
  // 63 px apart at f=500 px and 6.3 cm between the eyes means 50 cm away.
  const p = headInCamera(
    { x: 0.4685, y: 0.5, z: 0 },
    { x: 0.5315, y: 0.5, z: 0 },
    { ...image, ipdCm: 6.3 },
  );
  closePoint(p, { x: 0, y: 0, z: 50 });
});

test('headInCamera reports image-right as +x and image-down as +y', () => {
  const p = headInCamera(
    { x: 0.5685, y: 0.7, z: 0 },
    { x: 0.6315, y: 0.7, z: 0 },
    { ...image, ipdCm: 6.3 },
  );
  closePoint(p, { x: 10, y: 10, z: 50 });
});

test('headInCamera keeps the distance when the head turns', () => {
  // Turned 60 degrees: the eyes look half as far apart, the rest of the gap is in depth.
  const half = 0.0315 / 2;
  const depth = 0.063 * Math.sin(Math.PI / 3);
  const p = headInCamera(
    { x: 0.5 - half, y: 0.5, z: 0 },
    { x: 0.5 + half, y: 0.5, z: depth },
    { ...image, ipdCm: 6.3 },
  );
  close(p.z, 50);
});

test('cameraToScreen mirrors left/right and up/down for a level camera', () => {
  const pose = { position: { x: 0, y: 18, z: 0 }, yawDeg: 0, pitchDeg: 0 };
  // Image-right is the viewer's left, image-down is down.
  closePoint(cameraToScreen({ x: 10, y: 5, z: 50 }, pose), { x: -10, y: 13, z: 50 });
});

test('cameraToScreen applies the camera tilt', () => {
  const pose = { position: { x: 0, y: -30, z: 0 }, yawDeg: 0, pitchDeg: 30 };
  const p = cameraToScreen({ x: 0, y: 0, z: 60 }, pose);
  closePoint(p, { x: 0, y: 0, z: 60 * Math.cos(Math.PI / 6) });
});

test('cameraToScreen applies the camera turn', () => {
  const pose = { position: { x: 40, y: 0, z: 0 }, yawDeg: -30, pitchDeg: 0 };
  const p = cameraToScreen({ x: 0, y: 0, z: 80 }, pose);
  closePoint(p, { x: 0, y: 0, z: 80 * Math.cos(Math.PI / 6) });
});

// What headInCamera would report for an eye, if the assumed field of view were `assumed`
// while the real one is `actual`: sideways values are unaffected, depth is scaled.
function seenWithWrongFov(eye, pose, actual, assumed) {
  const seen = screenToCamera(eye, pose);
  const ratio = Math.tan((actual * Math.PI) / 360) / Math.tan((assumed * Math.PI) / 360);
  return { ...seen, z: seen.z * ratio };
}

test('calibrate keeps a mounted camera level when the eyes sit above the screen centre', () => {
  const pose = { position: { x: 0, y: 10, z: 0 }, yawDeg: 0, pitchDeg: 0 };
  const eye = { x: 0, y: 20, z: 55 };
  const seen = seenWithWrongFov(eye, pose, 54, 65);

  const solved = calibrate(seen, { position: pose.position, eye, mounted: true, hfovDeg: 65 });

  close(solved.yawDeg, 0);
  close(solved.pitchDeg, 0);
  close(solved.hfovDeg, 54);
});

test('calibrate solves turn, tilt and field of view for a camera beside the screen', () => {
  const pose = { position: { x: 45, y: -25, z: 3 }, yawDeg: -34, pitchDeg: 19 };
  const eye = { x: 0, y: 12, z: 62 };
  const seen = seenWithWrongFov(eye, pose, 54, 65);

  const solved = calibrate(seen, { position: pose.position, eye, mounted: false, hfovDeg: 65 });

  close(solved.yawDeg, pose.yawDeg);
  close(solved.pitchDeg, pose.pitchDeg);
  close(solved.hfovDeg, 54);
});

test('calibrate keeps a known field of view and still aims when the measured offsets are rough', () => {
  const truth = { position: { x: 45, y: -25, z: 3 }, yawDeg: -34, pitchDeg: 19 };
  const eye = { x: 0, y: 12, z: 62 };
  const seen = screenToCamera(eye, truth);
  const rough = { x: 49, y: -22, z: 3 };

  const solved = calibrate(seen, { position: rough, eye, mounted: false, hfovDeg: 54, fitFov: false });

  close(solved.hfovDeg, 54);
  // The eyes land on the line from the camera to where they really are.
  const got = cameraToScreen(seen, { position: rough, ...solved });
  const unit = (p) => {
    const d = { x: p.x - rough.x, y: p.y - rough.y, z: p.z - rough.z };
    const length = Math.hypot(d.x, d.y, d.z);
    return { x: d.x / length, y: d.y / length, z: d.z / length };
  };
  closePoint(unit(got), unit(eye));
});

test('calibrate returns null when the distances cannot fit what the camera sees', () => {
  const options = { position: { x: 0, y: 10, z: 0 }, eye: { x: 0, y: 0, z: 20 }, mounted: true, hfovDeg: 65 };
  assert.equal(calibrate({ x: 40, y: 0, z: 30 }, options), null);
});

test('approach gives the same result at 60 and 120 frames per second', () => {
  const once = approach(0, 10, 1 / 60, 0.05);
  const twice = approach(approach(0, 10, 1 / 120, 0.05), 10, 1 / 120, 0.05);
  close(once, twice);
  assert.ok(once > 0 && once < 10);
});

test('OneEuroFilter passes the first sample through and damps a later jump', () => {
  const filter = new OneEuroFilter({ minCutoff: 1, beta: 0 });
  assert.equal(filter.filter(10, 0), 10);
  const next = filter.filter(20, 1 / 30);
  assert.ok(next > 10 && next < 20, `got ${next}`);
});

test('OneEuroFilter lags less on fast motion when beta is raised', () => {
  const run = (beta) => {
    const filter = new OneEuroFilter({ minCutoff: 1, beta });
    filter.filter(0, 0);
    return filter.filter(30, 1 / 30);
  };
  assert.ok(run(0.5) > run(0));
});

test('coast carries the last motion a short way and then stops', () => {
  let state = { position: 10, velocity: 30 };
  for (let i = 0; i < 300; i++) state = coast(state, 1 / 60, 0.15);
  close(state.position, 10 + 30 * 0.15);
  close(state.velocity, 0);
});

test('coast gives the same result at 60 and 120 frames per second', () => {
  const start = { position: 0, velocity: 20 };
  const once = coast(start, 1 / 60, 0.15);
  const twice = coast(coast(start, 1 / 120, 0.15), 1 / 120, 0.15);
  close(once.position, twice.position);
  close(once.velocity, twice.velocity);
});

test('nearFrameEdge is false for a face in the middle of the picture', () => {
  assert.equal(nearFrameEdge({ x: 0.45, y: 0.45 }, { x: 0.55, y: 0.45 }), false);
});

test('nearFrameEdge is true once the face starts to leave any side', () => {
  assert.equal(nearFrameEdge({ x: 0.02, y: 0.5 }, { x: 0.12, y: 0.5 }), true);
  assert.equal(nearFrameEdge({ x: 0.88, y: 0.5 }, { x: 0.98, y: 0.5 }), true);
  assert.equal(nearFrameEdge({ x: 0.45, y: 0.08 }, { x: 0.55, y: 0.08 }), true);
  assert.equal(nearFrameEdge({ x: 0.45, y: 0.9 }, { x: 0.55, y: 0.9 }), true);
});

// Inverse of cameraToScreen, used only to build test inputs.
function screenToCamera(point, { position, yawDeg, pitchDeg }) {
  const yaw = (yawDeg * Math.PI) / 180;
  const pitch = (pitchDeg * Math.PI) / 180;
  const d = { x: point.x - position.x, y: point.y - position.y, z: point.z - position.z };
  const x1 = d.x * Math.cos(yaw) - d.z * Math.sin(yaw);
  const z1 = d.x * Math.sin(yaw) + d.z * Math.cos(yaw);
  const y2 = d.y * Math.cos(pitch) - z1 * Math.sin(pitch);
  const z2 = d.y * Math.sin(pitch) + z1 * Math.cos(pitch);
  return { x: -x1, y: -y2, z: z2 };
}

// A target that moves steadily but is only reported 30 times a second, shown on a faster screen.
test('glide turns 30 readings a second into nearly steady motion, without falling far behind', () => {
  for (const hz of [100, 120, 180]) {
    let target = 0;
    let next = 0;
    let state = { mid: 0, value: 0 };
    const speeds: number[] = [];
    const lags: number[] = [];
    for (let frame = 0; frame < hz * 4; frame++) {
      const time = frame / hz;
      if (time >= next - 1e-9) {
        next += 1 / 30;
        target = next;
      }
      const before = state.value;
      state = glide(state, target, 1 / hz, 0.03);
      if (time > 2) {
        speeds.push((state.value - before) * hz);
        lags.push(time - state.value);
      }
    }
    const [slowest, fastest] = [Math.min(...speeds), Math.max(...speeds)];
    assert.ok(slowest > 0.85 && fastest < 1.15, `${hz} Hz: speed ${slowest.toFixed(2)} to ${fastest.toFixed(2)}`);
    const lag = lags.reduce((sum, l) => sum + l, 0) / lags.length;
    assert.ok(lag < 0.07, `${hz} Hz: ${lag.toFixed(3)} s behind`);
  }
});
