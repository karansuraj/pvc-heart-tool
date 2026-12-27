import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera, Vector3 } from 'three';
import { addHandMove, applyHeadView, dragForRoll, noHandMotion, orbit, rollView, shiftView, stepHandMotion } from '../../src/tracking/view.ts';

const close = (actual: number, expected: number, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${expected}, got ${actual}`);

// A camera like the viewer's, orbiting 4 units from the origin.
function viewer() {
  const camera = new PerspectiveCamera(45, 1.5, 0.1, 100);
  camera.position.set(2, 1, Math.sqrt(11));
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  return camera;
}

// Where a world point lands on screen, -1 to 1.
function onScreen(camera: PerspectiveCamera, point: Vector3) {
  camera.updateMatrixWorld();
  return point.clone().project(camera);
}

// A point given in the viewer's directions: right, up and toward the viewer from the target.
const around = (camera: PerspectiveCamera, x: number, y: number, z: number) =>
  new Vector3(x, y, z).applyQuaternion(camera.quaternion);

test('a head at rest leaves the picture as it was', () => {
  const camera = viewer();
  const position = camera.position.clone();
  const projection = camera.projectionMatrix.clone();

  applyHeadView(camera, { x: 0, y: 0, z: 0 }, 60, 4);

  close(camera.position.distanceTo(position), 0);
  camera.projectionMatrix.elements.forEach((value, i) => close(value, projection.elements[i]));
});

test('the plane through the target stays put like the frame of a window', () => {
  const camera = viewer();
  const corner = around(camera, 0.8, -0.5, 0);
  const before = onScreen(camera, corner);

  applyHeadView(camera, { x: 12, y: 7, z: -15 }, 60, 4);

  const after = onScreen(camera, corner);
  close(after.x, before.x);
  close(after.y, before.y);
});

test('moving your head right shows what is behind the window shifting right', () => {
  const camera = viewer();
  const behind = around(camera, 0, 0, -1);

  applyHeadView(camera, { x: 10, y: 0, z: 0 }, 60, 4);

  assert.ok(onScreen(camera, behind).x > 0.01);
});

test('the viewpoint turns by the same angle as your head', () => {
  const camera = viewer();
  const rest = camera.position.clone();

  applyHeadView(camera, { x: 60 * Math.tan(0.2), y: 0, z: 0 }, 60, 4);

  // Seen from the target, the camera swung 0.2 radians sideways.
  close(Math.atan2(camera.position.distanceTo(rest), 4), 0.2);
});

test('leaning very close never takes the camera through the model', () => {
  const camera = viewer();

  applyHeadView(camera, { x: 0, y: 0, z: -200 }, 60, 4);

  assert.ok(camera.position.length() > 0.5, `got ${camera.position.length()}`);
  assert.ok(camera.position.dot(viewer().position) > 0);
});

// Hand movement, applied the way the viewer applies it: orbit, look back at the target, then roll.
function moved(drags: { yaw: number; pitch: number }[], roll = 0) {
  const camera = viewer();
  const target = new Vector3();
  for (const drag of drags) {
    const { yaw, pitch } = dragForRoll(drag, roll);
    orbit(camera.position, target, yaw, pitch);
    camera.lookAt(target);
  }
  rollView(camera, target, roll);
  return camera;
}

// How the point of the heart facing the viewer moves on screen.
function facingShift(drag: { yaw: number; pitch: number }, roll = 0) {
  const before = moved([], roll);
  const facing = before.position.clone().setLength(1);
  const from = onScreen(before, facing);
  const to = onScreen(moved([drag], roll), facing);
  return { x: (to.x - from.x) * before.aspect, y: to.y - from.y };
}

// The angle of the heart's upright axis on screen, in radians anticlockwise from vertical.
function lean(camera: PerspectiveCamera) {
  const base = onScreen(camera, new Vector3(0, 0, 0));
  const top = onScreen(camera, new Vector3(0, 0.5, 0));
  return Math.atan2(-(top.x - base.x) * camera.aspect, top.y - base.y);
}

test('dragging moves the side of the heart facing you the same way', () => {
  const right = facingShift({ yaw: 0.2, pitch: 0 });
  assert.ok(right.x > 0.05 && Math.abs(right.y) < right.x / 3, JSON.stringify(right));
  const down = facingShift({ yaw: 0, pitch: 0.2 });
  assert.ok(down.y < -0.05 && Math.abs(down.x) < -down.y / 3, JSON.stringify(down));
});

test('no amount of one-handed dragging leans the heart in the screen plane', () => {
  // Wandering loops, the kind that build up a lean when turns are stacked onto the model.
  const drags = Array.from({ length: 200 }, (_, i) => ({ yaw: 0.15 * Math.sin(i / 5), pitch: 0.12 * Math.cos(i / 7) + 0.02 }));
  for (let count = 10; count <= drags.length; count += 10) close(lean(moved(drags.slice(0, count))), 0, 1e-6);
});

test('dragging up or down stops short of looking straight along the upright axis', () => {
  for (const pitch of [0.3, -0.3]) {
    const camera = moved(Array.from({ length: 30 }, () => ({ yaw: 0, pitch })));
    const elevation = Math.asin(camera.position.y / camera.position.length());
    close(Math.abs(elevation), (75 * Math.PI) / 180, 1e-6);
    close(camera.position.length(), 4, 1e-6);
  }
});

test('a two-handed roll turns the picture anticlockwise without moving the viewpoint', () => {
  const camera = moved([], 0.4);
  close(camera.position.distanceTo(viewer().position), 0);
  close(lean(camera), 0.4, 1e-6);
});

test('after a roll, dragging still moves the facing side the way your hand went', () => {
  const right = facingShift({ yaw: 0.2, pitch: 0 }, Math.PI / 2);
  assert.ok(right.x > 0.05 && Math.abs(right.y) < right.x / 2, JSON.stringify(right));
});

test('hand movements reach the screen in full, a little at a time', () => {
  const motion = noHandMotion();
  addHandMove(motion, { yaw: 0.3, pitch: -0.1, roll: 0.2, panX: 0.1, panY: -0.05 });

  const steps = Array.from({ length: 120 }, () => stepHandMotion(motion, 1 / 120));

  assert.ok(steps[0].yaw > 0 && steps[0].yaw < 0.05, `first step ${steps[0].yaw}`);
  close(steps.reduce((sum, step) => sum + step.yaw, 0), 0.3, 1e-4);
  close(steps.reduce((sum, step) => sum + step.pitch, 0), -0.1, 1e-4);
  close(motion.shown.roll, 0.2, 1e-4);
  close(motion.shown.x, 0.1, 1e-4);
  close(motion.shown.y, -0.05, 1e-4);
});

test('a drag made after a roll is converted using where the roll is heading', () => {
  const motion = noHandMotion();
  addHandMove(motion, { yaw: 0, pitch: 0, roll: Math.PI / 2, panX: 0, panY: 0 });
  addHandMove(motion, { yaw: 0.2, pitch: 0, roll: 0, panX: 0, panY: 0 });
  close(motion.target.yaw, 0, 1e-9);
  close(motion.target.pitch, 0.2, 1e-9);
});

test('shifting moves the heart across the screen, and it still turns about its own centre', () => {
  const camera = viewer();
  shiftView(camera, 0.3, -0.2); // right and down, in screen heights

  const centre = () => onScreen(camera, new Vector3());
  close(centre().x, (2 * 0.3) / camera.aspect);
  close(centre().y, -0.4);

  orbit(camera.position, new Vector3(), 1, 0.3);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  close(centre().x, (2 * 0.3) / camera.aspect);
  close(centre().y, -0.4);
});

test('clicks still land where they look after a shift', () => {
  const camera = viewer();
  shiftView(camera, 0.3, -0.2);
  const point = new Vector3(0.4, 0.2, 0.1);
  const back = point.clone().project(camera).unproject(camera);
  close(back.distanceTo(point), 0, 1e-6);
});

test('hands cannot push the heart out of sight', () => {
  const motion = noHandMotion();
  for (let i = 0; i < 50; i++) addHandMove(motion, { yaw: 0, pitch: 0, roll: 0, panX: 0.1, panY: -0.1 });
  close(motion.target.x, 0.4);
  close(motion.target.y, -0.4);
});
