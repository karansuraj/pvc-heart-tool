import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera, Vector3 } from 'three';
import { easeTurn, orbit, readTurn } from '../src/components/turntable.ts';

const target = new Vector3();

function viewer() {
  const camera = new PerspectiveCamera(45, 1.5, 0.1, 100);
  camera.position.set(2, 1, Math.sqrt(11));
  camera.lookAt(target);
  camera.updateMatrixWorld();
  return camera;
}

function drag(camera: PerspectiveCamera, yaw: number, pitch: number) {
  orbit(camera, target, yaw, pitch);
  camera.lookAt(target);
  camera.updateMatrixWorld();
}

const rightOf = (camera: PerspectiveCamera) => new Vector3(1, 0, 0).applyQuaternion(camera.quaternion);

// How the point of the heart facing the viewer moves on screen when dragged.
function facingShift(camera: PerspectiveCamera, yaw: number, pitch: number) {
  const facing = camera.position.clone().setLength(1);
  const from = facing.clone().project(camera);
  const after = camera.clone();
  drag(after, yaw, pitch);
  const to = facing.clone().project(after);
  return { x: (to.x - from.x) * camera.aspect, y: to.y - from.y };
}

test('dragging downward goes right over the top and all the way round, without a jump', () => {
  const camera = viewer();
  const start = camera.quaternion.clone();
  let wentUpsideDown = false;
  for (let i = 0; i < 126; i++) {
    const before = camera.quaternion.clone();
    drag(camera, 0, (2 * Math.PI) / 126);
    assert.ok(before.angleTo(camera.quaternion) < 0.06, `jumped at step ${i}`);
    wentUpsideDown ||= camera.up.y < 0;
  }
  assert.ok(wentUpsideDown);
  assert.ok(camera.quaternion.angleTo(start) < 0.01, `ended ${camera.quaternion.angleTo(start)} away`);
  assert.ok(Math.abs(camera.position.length() - 4) < 1e-6);
});

test('it never leans, however the drag wanders', () => {
  const camera = viewer();
  for (let i = 0; i < 400; i++) {
    drag(camera, 0.15 * Math.sin(i / 5), 0.12 * Math.cos(i / 7) + 0.03);
    assert.ok(Math.abs(rightOf(camera).y) < 1e-6, `leaning at step ${i}: ${rightOf(camera).y}`);
  }
});

test('the side facing you follows the drag, upright or upside down', () => {
  const upright = viewer();
  const flipped = viewer();
  drag(flipped, 0, Math.PI); // over the top to the far side, upside down
  assert.ok(flipped.up.y < 0);
  for (const camera of [upright, flipped]) {
    const right = facingShift(camera, 0.2, 0);
    assert.ok(right.x > 0.05 && Math.abs(right.y) < right.x / 3, JSON.stringify(right));
    const down = facingShift(camera, 0, 0.2);
    assert.ok(down.y < -0.05 && Math.abs(down.x) < -down.y / 3, JSON.stringify(down));
  }
});

test('easing back from upside down ends upright where it should, without a jump', () => {
  const home = viewer();
  const camera = viewer();
  drag(camera, 1, 2.6);
  assert.ok(camera.up.y < 0);
  const goal = readTurn(home, target);
  let arrived = false;
  for (let i = 0; i < 200 && !arrived; i++) {
    const before = camera.quaternion.clone();
    arrived = easeTurn(camera, target, goal, 0.08);
    camera.lookAt(target);
    assert.ok(before.angleTo(camera.quaternion) < 0.45, `jumped at step ${i}`);
  }
  assert.ok(arrived);
  assert.ok(camera.position.distanceTo(home.position) < 1e-6 && camera.up.y > 0);
});
