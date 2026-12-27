import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PinchClutch, Manipulator, ViewHold, measureHand } from '../../src/tracking/gestures.ts';

const picture = { width: 1000, height: 1000 };
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `expected ${expected}, got ${actual}`);

// A synthetic 21-point hand. `gap` is the thumb-to-index distance relative to palm size.
function hand({ x = 0.5, y = 0.5, gap = 1, fingers = 'extended', angle = -Math.PI / 2, palm = 0.1 } = {}) {
  const at = (distance, turn = 0) => ({
    x: x + Math.cos(angle + turn) * distance,
    y: y + Math.sin(angle + turn) * distance,
    z: 0,
  });
  const points = Array.from({ length: 21 }, () => at(palm));
  points[0] = { x, y, z: 0 };
  points[9] = at(palm);
  const index = at(palm * 1.8);
  points[8] = index;
  points[4] = { x: index.x + gap * palm, y: index.y, z: 0 };
  for (const [tip, middle] of [[12, 10], [16, 14], [20, 18]]) {
    points[middle] = at(palm * 1.4);
    points[tip] = at(palm * (fingers === 'extended' ? 2 : 0.9));
  }
  return points;
}
const open = (where) => hand({ ...where, gap: 1 });
const pinched = (where) => hand({ ...where, gap: 0.1 });
const seen = (options) => measureHand(hand(options), picture);

test('a pinch engages only after an open hand and a short hold', () => {
  const clutch = new PinchClutch();
  assert.equal(clutch.update(seen({ gap: 1 }), 0), false);
  assert.equal(clutch.update(seen({ gap: 0.1 }), 100), false);
  assert.equal(clutch.update(seen({ gap: 0.1 }), 200), false);
  assert.equal(clutch.update(seen({ gap: 0.1 }), 260), true);
});

test('a curled hand resting against the chin never engages', () => {
  const clutch = new PinchClutch();
  for (let t = 0; t <= 2000; t += 100) {
    assert.equal(clutch.update(seen({ gap: 0.1, fingers: 'curled' }), t), false);
  }
});

function engaged() {
  const clutch = new PinchClutch();
  clutch.update(seen({ gap: 1 }), 0);
  clutch.update(seen({ gap: 0.1 }), 100);
  clutch.update(seen({ gap: 0.1 }), 300);
  return clutch;
}

test('a slightly loosened pinch holds, one that stays open lets go', () => {
  const clutch = engaged();
  assert.equal(clutch.update(seen({ gap: 0.4 }), 333), true);
  assert.equal(clutch.update(seen({ gap: 0.6 }), 366), true);
  assert.equal(clutch.update(seen({ gap: 0.6 }), 520), false);
});

test('one bad reading of the fingertips does not break the grip', () => {
  const clutch = engaged();
  assert.equal(clutch.update(seen({ gap: 0.9 }), 333), true);
  assert.equal(clutch.update(seen({ gap: 0.1 }), 366), true);
  assert.equal(clutch.update(seen({ gap: 0.9 }), 500), true);
});

test('a brief tracking dropout keeps the grip, a long one releases it', () => {
  const clutch = engaged();
  assert.equal(clutch.update(null, 380), true);
  assert.equal(clutch.update(null, 700), true);
  assert.equal(clutch.update(null, 900), false);
});

// Opens then pinches the given hands, and returns the manipulator once it has hold.
function grab(...places) {
  const manipulator = new Manipulator();
  manipulator.update(places.map(open), 0, picture);
  manipulator.update(places.map(pinched), 100, picture);
  manipulator.update(places.map(pinched), 300, picture);
  return manipulator;
}

test('moving a hand that is not pinching changes nothing', () => {
  const manipulator = new Manipulator();
  manipulator.update([open({ x: 0.5 })], 0, picture);
  const move = manipulator.update([open({ x: 0.4 })], 33, picture);
  assert.deepEqual(move, { grabbed: 0, yaw: 0, pitch: 0, roll: 0, zoom: 1, panX: 0, panY: 0 });
});

test('dragging a pinch to your right turns the model to the right', () => {
  // The picture is not mirrored: the viewer's right is toward smaller x.
  const move = grab({ x: 0.5 }).update([pinched({ x: 0.45 })], 333, picture);
  assert.equal(move.grabbed, 1);
  assert.ok(move.yaw > 0);
  assert.ok(Math.abs(move.pitch) < 1e-9);
  assert.equal(move.zoom, 1);
});

test('dragging a pinch upward tips the model upward', () => {
  const move = grab({ y: 0.5 }).update([pinched({ y: 0.45 })], 333, picture);
  assert.ok(move.pitch < 0);
  assert.ok(Math.abs(move.yaw) < 1e-9);
});

test('twisting the wrist does not turn the model', () => {
  const move = grab({}).update([pinched({ angle: -Math.PI / 2 - 0.2 })], 333, picture);
  assert.equal(move.roll, 0);
});

test('one drag turns the model about both axes at once', () => {
  const move = grab({ x: 0.5, y: 0.5 }).update([pinched({ x: 0.45, y: 0.45 })], 333, picture);
  assert.ok(move.yaw > 0 && move.pitch < 0, `got ${move.yaw}, ${move.pitch}`);
});

test('a hand held still with a jittery reading barely moves the model', () => {
  const manipulator = grab({ x: 0.5 });
  let turned = 0;
  for (let i = 1; i <= 30; i++) {
    const x = 0.5 + (i % 2 ? 0.004 : -0.004);
    turned += Math.abs(manipulator.update([pinched({ x })], 300 + i * 33, picture).yaw);
  }
  // Unsmoothed, 0.008 of travel per frame would add up to more than 2 radians.
  assert.ok(turned < 0.6, `turned ${turned}`);
});

test('a flickering pinch reading does not stall a drag', () => {
  const manipulator = grab({ x: 0.6 });
  manipulator.update([pinched({ x: 0.57 })], 333, picture);
  const move = manipulator.update([open({ x: 0.54 })], 366, picture);
  assert.equal(move.grabbed, 1);
  assert.ok(move.yaw > 0);
});

test('a dropped camera frame neither releases nor jerks the model', () => {
  const manipulator = grab({ x: 0.5 });
  manipulator.update([pinched({ x: 0.47 })], 333, picture);
  const gap = manipulator.update([], 366, picture);
  assert.equal(gap.grabbed, 1);
  assert.equal(gap.yaw, 0);
  assert.ok(manipulator.update([pinched({ x: 0.44 })], 400, picture).yaw > 0);
});


test('steering two pinches rolls the model', () => {
  const manipulator = grab({ x: 0.35 }, { x: 0.65 });
  // Right hand (smaller x) up and left hand down is anticlockwise to the viewer.
  const move = manipulator.update([pinched({ x: 0.35, y: 0.45 }), pinched({ x: 0.65, y: 0.55 })], 333, picture);
  assert.ok(move.roll > 0, `got ${move.roll}`);
});

test('fingertips shifting inside a pinch do not zoom', () => {
  const manipulator = grab({ x: 0.35 }, { x: 0.65 });
  const move = manipulator.update([hand({ x: 0.35, gap: 0.25 }), pinched({ x: 0.65 })], 333, picture);
  assert.equal(move.zoom, 1);
  assert.equal(move.roll, 0);
});

test('nothing zooms while the fingers are opening to let go', () => {
  const manipulator = grab({ x: 0.35 }, { x: 0.65 });
  const move = manipulator.update([open({ x: 0.3 }), open({ x: 0.7 })], 333, picture);
  assert.equal(move.zoom, 1);
  assert.equal(move.roll, 0);
});

test('letting go takes back the drift from just before the fingers opened', () => {
  const manipulator = grab({ x: 0.35 }, { x: 0.65 });
  let zoom = 1;
  const step = (hands, t) => { zoom *= manipulator.update(hands, t, picture).zoom; };
  // A deliberate zoom, then a pause.
  for (let t = 333; t <= 700; t += 33) step([pinched({ x: 0.3 }), pinched({ x: 0.7 })], t);
  const settled = zoom;
  assert.ok(settled > 1.2);
  // The hands start pulling away while still pinched, then open.
  step([pinched({ x: 0.27 }), pinched({ x: 0.73 })], 733);
  for (let t = 766; t <= 1300; t += 33) step([open({ x: 0.25 }), open({ x: 0.75 })], t);
  assert.ok(Math.abs(zoom - settled) < 1e-9, `${settled} became ${zoom}`);
});

test('after one hand lets go, the other carries on turning the model', () => {
  const manipulator = grab({ x: 0.35 }, { x: 0.65 });
  const oneOpen = (x) => [pinched({ x }), open({ x: 0.65 })];
  for (let t = 333; t <= 800; t += 33) manipulator.update(oneOpen(0.35), t, picture);
  const move = manipulator.update(oneOpen(0.3), 833, picture);
  assert.equal(move.grabbed, 1);
  assert.ok(move.yaw > 0);
});

test('letting go with both hands, one just after the other, does not turn the model', () => {
  const manipulator = grab({ x: 0.35 }, { x: 0.65 });
  let turned = 0;
  let x = 0.35;
  for (let t = 333; t <= 900; t += 33) {
    x -= 0.01;
    // The other hand opens first; this one follows a moment later.
    const later = t < 433 ? pinched({ x }) : open({ x });
    const move = manipulator.update([later, open({ x: 0.65 })], t, picture);
    turned += Math.abs(move.yaw) + Math.abs(move.pitch);
  }
  assert.equal(turned, 0);
});

test('ViewHold eases to a fixed viewpoint, ignores the head, then eases back', () => {
  const view = new ViewHold();
  const at = (x) => ({ x, y: 0, z: 60 });
  const run = (live, fixed) => {
    for (let i = 0; i < 120; i++) view.update(live, fixed, 1 / 60);
    return view.update(live, fixed, 1 / 60);
  };
  assert.deepEqual(view.update(at(10), null, 1 / 60), at(10));

  const entering = view.update(at(10), at(0), 1 / 60);
  assert.ok(entering.x > 0 && entering.x < 10, `got ${entering.x}`);
  assert.deepEqual(run(at(25), at(0)), at(0));

  const leaving = view.update(at(10), null, 1 / 60);
  assert.ok(leaving.x > 0 && leaving.x < 10, `got ${leaving.x}`);
  assert.deepEqual(run(at(10), null), at(10));
});

test('pulling two pinches apart zooms in without rotating', () => {
  const manipulator = grab({ x: 0.35 }, { x: 0.65 });
  const move = manipulator.update([pinched({ x: 0.3 }), pinched({ x: 0.7 })], 333, picture);
  assert.equal(move.grabbed, 2);
  assert.ok(move.zoom > 1);
  assert.equal(move.yaw, 0);
  assert.equal(move.pitch, 0);
});

test('a second hand leaving does not jerk the model', () => {
  const manipulator = grab({ x: 0.35 }, { x: 0.65 });
  manipulator.update([pinched({ x: 0.35 })], 900, picture);
  const move = manipulator.update([pinched({ x: 0.35 })], 933, picture);
  assert.deepEqual(move, { grabbed: 1, yaw: 0, pitch: 0, roll: 0, zoom: 1, panX: 0, panY: 0 });
});

test('a tracking jump does not spin the model', () => {
  const move = grab({ x: 0.3 }).update([pinched({ x: 0.55 })], 333, picture);
  assert.equal(move.yaw, 0);
});

test('holding the key grips the raised hand at once, without a pinch', () => {
  const manipulator = new Manipulator();
  const raised = open({ x: 0.5, y: 0.4 });
  const resting = open({ x: 0.2, y: 0.9 });
  const options = { keyHeld: true };
  assert.equal(manipulator.update([raised, resting], 0, picture, options).grabbed, 1);
  const move = manipulator.update([open({ x: 0.45, y: 0.4 }), resting], 33, picture, options);
  assert.ok(move.yaw > 0);
  assert.equal(manipulator.update([open({ x: 0.45, y: 0.4 }), resting], 66, picture).grabbed, 0);
});

test('the same hand movement turns the model as far from a distance as up close', () => {
  // Twice as far away, the hand looks half the size and travels half as far in the picture.
  const near = grab({ x: 0.5, palm: 0.1 }).update([pinched({ x: 0.44, palm: 0.1 })], 333, picture);
  const far = grab({ x: 0.5, palm: 0.05 }).update([pinched({ x: 0.47, palm: 0.05 })], 333, picture);
  assert.ok(Math.abs(far.yaw / near.yaw - 1) < 0.2, `near ${near.yaw}, far ${far.yaw}`);
});

// Two pinches, gripping at x 0.35 and 0.65, then taken through the given positions one frame at a time.
function steerThrough(manipulator, places, from = 333) {
  const total = { panX: 0, panY: 0, roll: 0, zoom: 1 };
  places.forEach(([first, second], i) => {
    const move = manipulator.update([pinched(first), pinched(second)], from + i * 33, picture);
    total.panX += move.panX;
    total.panY += move.panY;
    total.roll += move.roll;
    total.zoom *= move.zoom;
  });
  return total;
}
const both = () => grab({ x: 0.35 }, { x: 0.65 });
const path = (frames, at) => Array.from({ length: frames }, (_, i) => at((i + 1) / frames));
const together = (dx, dy, frames = 12) =>
  path(frames, (k) => [{ x: 0.35 + dx * k, y: 0.5 + dy * k }, { x: 0.65 + dx * k, y: 0.5 + dy * k }]);

test('two pinches moved together shift the model the way they went', () => {
  // The viewer's right is toward smaller x in the unmirrored picture; up is smaller y.
  const right = steerThrough(both(), together(-0.2, 0));
  assert.ok(right.panX > 0.15 && Math.abs(right.panY) < 1e-9, JSON.stringify(right));
  close(right.zoom, 1);
  close(right.roll, 0);
  const up = steerThrough(both(), together(0, -0.2));
  assert.ok(up.panY > 0.15 && Math.abs(up.panX) < 1e-9, JSON.stringify(up));
});

test('a little drift of both hands does not shift the model', () => {
  const moved = steerThrough(both(), together(-0.03, 0.02));
  assert.equal(moved.panX, 0);
  assert.equal(moved.panY, 0);
});

test('zooming or steering with one hand staying still does not shift the model', () => {
  const zoomed = steerThrough(both(), path(12, (k) => [{ x: 0.35 - 0.2 * k }, { x: 0.65 }]));
  assert.ok(zoomed.zoom > 1.4);
  assert.equal(zoomed.panX, 0);
  const steered = steerThrough(both(), path(12, (k) => [{ x: 0.35, y: 0.5 - 0.15 * k }, { x: 0.65 }]));
  assert.ok(Math.abs(steered.roll) > 0.3);
  assert.equal(steered.panY, 0);
});

// Each frame's movement while two pinches go through the given positions.
function framesThrough(manipulator, places, from) {
  return places.map(([first, second], i) =>
    manipulator.update([pinched(first), pinched(second)], from + i * 33, picture));
}
const apartFrom = (x, frames = 15) => path(frames, (k) => [{ x: x[0] - 0.15 * k }, { x: x[1] + 0.15 * k }]);

test('after shifting, pulling apart zooms without letting go first', () => {
  const manipulator = both();
  steerThrough(manipulator, together(-0.15, 0));
  const zoomed = steerThrough(manipulator, apartFrom([0.2, 0.5]), 729);
  assert.ok(zoomed.zoom > 1.4, `zoom ${zoomed.zoom}`);
  assert.ok(Math.abs(zoomed.panX) < 0.02, `pan ${zoomed.panX}`);
});

test('after zooming, moving together shifts without letting go first', () => {
  const manipulator = both();
  steerThrough(manipulator, apartFrom([0.35, 0.65]));
  const shifted = steerThrough(
    manipulator, path(15, (k) => [{ x: 0.2 - 0.15 * k }, { x: 0.8 - 0.15 * k }]), 828);
  assert.ok(shifted.panX > 0.12, `pan ${shifted.panX}`);
  assert.ok(Math.abs(shifted.zoom - 1) < 0.02, `zoom ${shifted.zoom}`);
});

test('a shift eases in rather than switching on', () => {
  const manipulator = both();
  steerThrough(manipulator, apartFrom([0.35, 0.65]));
  const pans = framesThrough(
    manipulator, path(15, (k) => [{ x: 0.2 - 0.15 * k }, { x: 0.8 - 0.15 * k }]), 828).map((m) => m.panX);
  const full = pans.at(-1);
  assert.ok(pans[0] < 0.2 * full, `starts at ${pans[0]} of ${full}`);
  pans.slice(1).forEach((pan, i) => assert.ok(pan - pans[i] < 0.4 * full, `jumps: ${pans.join(', ')}`));
});

test('one uneven frame while shifting barely zooms or rolls', () => {
  const manipulator = both();
  steerThrough(manipulator, together(-0.2, 0));
  // Taken at face value this frame is a 14% zoom and a 0.12 radian roll; under a tenth gets through.
  const wobble = steerThrough(manipulator, [[{ x: 0.13, y: 0.48 }, { x: 0.47, y: 0.52 }]], 729);
  assert.ok(Math.abs(wobble.zoom - 1) < 0.014, `zoom ${wobble.zoom}`);
  assert.ok(Math.abs(wobble.roll) < 0.012, `roll ${wobble.roll}`);
});

test('pausing while shifting does not hand the grip back to zoom', () => {
  const manipulator = both();
  steerThrough(manipulator, together(-0.2, 0));
  // Still but for a tracker's jitter, then on the move again.
  const jitter = path(15, (k) => [{ x: 0.15 + (Math.round(k * 15) % 2) * 0.002 }, { x: 0.45 }]);
  const still = steerThrough(manipulator, jitter, 729);
  assert.ok(Math.abs(still.zoom - 1) < 0.005, `zoom ${still.zoom}`);
  const on = steerThrough(manipulator, path(1, () => [{ x: 0.13 }, { x: 0.43 }]), 1224);
  assert.ok(on.panX > 0.02, `pan ${on.panX}`);
});

test('a new two-handed grip starts out not shifting', () => {
  const manipulator = both();
  steerThrough(manipulator, together(-0.2, 0));
  // Let go with both, then grip again.
  manipulator.update([open({ x: 0.15 }), open({ x: 0.45 })], 1000, picture);
  manipulator.update([open({ x: 0.15 }), open({ x: 0.45 })], 1300, picture);
  manipulator.update([pinched({ x: 0.15 }), pinched({ x: 0.45 })], 1400, picture);
  manipulator.update([pinched({ x: 0.15 }), pinched({ x: 0.45 })], 1600, picture);
  const apart = steerThrough(manipulator, path(6, (k) => [{ x: 0.15 - 0.1 * k }, { x: 0.45 + 0.1 * k }]), 1700);
  assert.ok(apart.zoom > 1.4, `zoom ${apart.zoom}`);
});

test('letting go takes back the last drift of a shift', () => {
  const manipulator = both();
  let shifted = steerThrough(manipulator, together(-0.2, 0)).panX;
  const step = (hands, t) => { shifted += manipulator.update(hands, t, picture).panX; };
  // Held still, then drifting on as the hands start to open.
  for (let t = 733; t <= 1100; t += 33) step([pinched({ x: 0.15 }), pinched({ x: 0.45 })], t);
  const settled = shifted;
  step([pinched({ x: 0.13 }), pinched({ x: 0.43 })], 1133);
  for (let t = 1166; t <= 1700; t += 33) step([open({ x: 0.11 }), open({ x: 0.41 })], t);
  close(shifted, settled);
});

// A pinch shaking by the same amount every frame: how much does the model turn back and forth?
function shake(at) {
  const manipulator = grab({ x: at });
  let turned = 0;
  for (let i = 0; i < 20; i++) {
    const move = manipulator.update([pinched({ x: at - (i % 2) * 0.012 })], 333 + i * 33, picture);
    turned += Math.abs(move.yaw);
  }
  return turned;
}

test('a hand partly out of the picture is steadied', () => {
  // At x 0.995 the thumb is past the edge of the picture; at 0.5 the whole hand is in view.
  assert.ok(shake(0.995) < 0.7 * shake(0.5), `edge ${shake(0.995)}, middle ${shake(0.5)}`);
});

test('the gripping hand running out of the picture is reported', () => {
  assert.equal(grab({ x: 0.5 }).clipped, false);
  assert.equal(grab({ x: 0.995 }).clipped, true);
});

test('a resting hand at the edge does not count while another has hold', () => {
  const manipulator = grab({ x: 0.5 });
  manipulator.update([pinched({ x: 0.5 }), open({ x: 0.995, y: 0.9 })], 333, picture);
  assert.equal(manipulator.clipped, false);
});
