import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PinchClutch, Manipulator, ViewHold, measureHand } from '../../src/tracking/gestures.ts';

const picture = { width: 1000, height: 1000 };
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `expected ${expected}, got ${actual}`);

// A synthetic 21-point hand. `gap` is the thumb-to-index distance relative to palm size,
// `reach` how far the index tip is from the wrist on the same scale: 1.8 pointing, under 1 in a fist.
function hand({ x = 0.5, y = 0.5, gap = 1, reach = 1.8, fingers = 'extended', angle = -Math.PI / 2, palm = 0.1 } = {}) {
  const at = (distance, turn = 0) => ({
    x: x + Math.cos(angle + turn) * distance,
    y: y + Math.sin(angle + turn) * distance,
    z: 0,
  });
  const points = Array.from({ length: 21 }, () => at(palm));
  points[0] = { x, y, z: 0 };
  points[9] = at(palm);
  const index = at(palm * reach);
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
const fist = (where) => hand({ ...where, gap: 0.1, reach: 0.85, fingers: 'curled' });
const seen = (options) => measureHand(hand(options), picture);

// Camera frames 33 ms apart, from one time up to another.
function frames(target, hands, from, to, ...rest) {
  let result;
  for (let t = from; t <= to; t += 33) result = target.update(hands, t, ...rest);
  return result;
}
// Holding an open hand up, long enough to be taken as meant, ending at time `until`.
const show = (target, hands, until, ...rest) => {
  frames(target, hands, until - 330, until - 33, ...rest);
  return target.update(hands, until, ...rest);
};

test('a pinch engages only after an open hand and a short hold', () => {
  const clutch = new PinchClutch();
  show(clutch, seen({ gap: 1 }), 0);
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
  show(clutch, seen({ gap: 1 }), 0);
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
  show(manipulator, places.map(open), 0, picture);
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

test('a fist is not a pinch, though its thumb and index finger touch', () => {
  const clutch = new PinchClutch();
  show(clutch, seen({ gap: 1 }), 0);
  const curled = measureHand(fist(), picture);
  assert.ok(curled.pinchRatio < 0.3, 'the fist would pass for a pinch on the gap alone');
  for (let t = 33; t <= 1000; t += 33) assert.equal(clutch.update(curled, t), false);
});

test('curling the hand up lets go', () => {
  const clutch = engaged();
  const curled = measureHand(fist(), picture);
  assert.equal(clutch.update(curled, 333), true);
  assert.equal(frames(clutch, curled, 366, 520), false);
});

test('one frame of an open hand is not enough for a hand just come into view', () => {
  const clutch = new PinchClutch();
  clutch.update(seen({ gap: 1 }), 0);
  for (let t = 33; t <= 1000; t += 33) assert.equal(clutch.update(seen({ gap: 0.1 }), t), false);
});

test('one bad reading while the open hand is held up does not start the wait again', () => {
  const clutch = new PinchClutch();
  frames(clutch, seen({ gap: 1 }), 0, 165);
  clutch.update(seen({ gap: 0.4 }), 198);
  frames(clutch, seen({ gap: 1 }), 231, 330);
  assert.equal(frames(clutch, seen({ gap: 0.1 }), 363, 560), true);
});

test('a hand that has been in use re-grips after only a moment open', () => {
  const clutch = engaged();
  frames(clutch, seen({ gap: 1 }), 333, 500);
  assert.equal(clutch.engaged, false);
  frames(clutch, seen({ gap: 0.45 }), 533, 2000);
  clutch.update(seen({ gap: 1 }), 2033);
  assert.equal(frames(clutch, seen({ gap: 0.1 }), 2066, 2300), true);
});

test('a hand left idle has to show itself open again', () => {
  const clutch = engaged();
  frames(clutch, seen({ gap: 1 }), 333, 500);
  frames(clutch, seen({ gap: 0.45 }), 533, 7000);
  clutch.update(seen({ gap: 1 }), 7033);
  assert.equal(frames(clutch, seen({ gap: 0.1 }), 7066, 7500), false);
});

test('a hand that went out of sight has to show itself open again', () => {
  const clutch = engaged();
  frames(clutch, seen({ gap: 1 }), 333, 500);
  frames(clutch, null, 533, 1200);
  clutch.update(seen({ gap: 1 }), 1233);
  assert.equal(frames(clutch, seen({ gap: 0.1 }), 1266, 1600), false);
});

const travel = (move) => Math.abs(move.yaw) + Math.abs(move.pitch) + Math.abs(move.roll) + Math.abs(move.zoom - 1);

// Feeds frames 33 ms apart and adds up everything that moved.
function moved(manipulator, hands, from, to) {
  let total = 0;
  let grabbed = 0;
  for (let t = from, i = 0; t <= to; t += 33, i++) {
    const move = manipulator.update(typeof hands === 'function' ? hands(i) : hands, t, picture);
    total += travel(move);
    grabbed = move.grabbed;
  }
  return { total, grabbed };
}

test('a hand that drops and relaxes stops turning the model', () => {
  const manipulator = grab({ x: 0.5 });
  const lowering = moved(manipulator, (i) => [fist({ x: 0.5, y: 0.5 + 0.02 * i })], 333, 800);
  assert.deepEqual(lowering, { total: 0, grabbed: 0 });
});

test('the grip does not jump to something else when your hand leaves', () => {
  const manipulator = grab({ x: 0.2 });
  // Gone, and something pinch-shaped turns up across the picture.
  const after = moved(manipulator, (i) => [pinched({ x: 0.8 - 0.01 * i })], 333, 1500);
  assert.deepEqual(after, { total: 0, grabbed: 0 });
});

test('the grip does not jump to something far smaller in the same place', () => {
  const manipulator = grab({ x: 0.5 });
  const after = moved(manipulator, (i) => [pinched({ x: 0.5 - 0.01 * i, palm: 0.03 })], 333, 1500);
  assert.deepEqual(after, { total: 0, grabbed: 0 });
});

// Someone behind you: their hands look much smaller than yours.
const farOpen = open({ x: 0.85, palm: 0.05 });
const farPinched = (i = 0) => pinched({ x: 0.85 - 0.005 * i, palm: 0.05 });

test('a hand much farther away than yours cannot join your grip', () => {
  const manipulator = grab({ x: 0.3 });
  const mine = pinched({ x: 0.3 });
  moved(manipulator, [mine, farOpen], 333, 900);
  const joined = moved(manipulator, (i) => [mine, farPinched(i)], 933, 1500);
  assert.deepEqual(joined, { total: 0, grabbed: 1 });
});

test('nor take over in the moments after yours is gone', () => {
  const manipulator = grab({ x: 0.3 });
  moved(manipulator, [open({ x: 0.3 })], 333, 600);
  moved(manipulator, [], 633, 1500);
  moved(manipulator, [farOpen], 1533, 2200);
  assert.deepEqual(moved(manipulator, (i) => [farPinched(i)], 2233, 3000), { total: 0, grabbed: 0 });
});

test('a smaller hand can take control once yours has been gone a while', () => {
  const manipulator = grab({ x: 0.3 });
  moved(manipulator, [], 333, 7000);
  moved(manipulator, [farOpen], 7033, 7600);
  assert.equal(moved(manipulator, [farPinched()], 7633, 8000).grabbed, 1);
});

test('a second reading of your own hand is not a second hand', () => {
  const manipulator = grab({ x: 0.5 });
  const mine = pinched({ x: 0.5 });
  const ghostly = (make) => [mine, make({ x: 0.51, palm: 0.08 })];
  moved(manipulator, ghostly(open), 333, 900);
  assert.equal(moved(manipulator, ghostly(pinched), 933, 1500).grabbed, 1);
});

test('your other hand still joins when it is held up open first', () => {
  const manipulator = grab({ x: 0.3 });
  const mine = pinched({ x: 0.3 });
  moved(manipulator, [mine, open({ x: 0.75 })], 333, 700);
  assert.equal(moved(manipulator, [mine, pinched({ x: 0.75 })], 733, 1000).grabbed, 2);
});

test('the manipulator says what the hand needs to do next', () => {
  const manipulator = new Manipulator();
  const after = (hands, from, to) => {
    moved(manipulator, hands, from, to);
    return manipulator.cue;
  };
  assert.equal(after([], 0, 33), 'none');
  assert.equal(after([fist()], 66, 600), 'show');
  assert.equal(after([open()], 633, 1100), 'ready');
  assert.equal(after([hand({ gap: 0.45 })], 1133, 2500), 'open');
  assert.equal(after([fist()], 2533, 2800), 'fist');
});

// Seen in a recording: a stray reading left a second clutch behind, which later took over
// the gripping hand as it moved past, and the grip was lost mid-pinch.
test('a stray reading that has long gone cannot take your grip', () => {
  const manipulator = grab({ x: 0.3, y: 0.7 });
  const mine = (x) => pinched({ x, y: 0.7 });
  manipulator.update([mine(0.3), pinched({ x: 0.6, y: 0.7 })], 333, picture);
  // Well after the stray has gone, your hand travels to where it was.
  for (let i = 1; i <= 70; i++) {
    assert.equal(manipulator.update([mine(0.3 + 0.0075 * i)], 333 + 33 * i, picture).grabbed, 1, `frame ${i}`);
  }
});

test('a large false detection does not stop you getting started', () => {
  const manipulator = new Manipulator();
  const stray = fist({ x: 0.8, palm: 0.25 });
  show(manipulator, [open({ x: 0.3 }), stray], 0, picture);
  assert.equal(moved(manipulator, [pinched({ x: 0.3 }), stray], 33, 400).grabbed, 1);
});

// A busy or hot computer reads the camera far less often than 30 times a second.
// Opens then pinches, one reading every `every` ms, and says whether it took hold.
function grabsAt(every) {
  const manipulator = new Manipulator();
  let t = 0;
  for (; t <= 1200; t += every) manipulator.update([open()], t, picture);
  let grabbed = 0;
  for (const end = t + 1200; t <= end; t += every) grabbed = manipulator.update([pinched()], t, picture).grabbed;
  return grabbed;
}

test('a hand can still grab when the camera is read only a few times a second', () => {
  for (const every of [33, 101, 200, 333, 500]) assert.equal(grabsAt(every), 1, `every ${every} ms`);
});

test('at any reading rate, one open reading on its own is not enough', () => {
  for (const every of [200, 400]) {
    const clutch = new PinchClutch();
    clutch.update(seen({ gap: 1 }), 0);
    for (let t = every; t <= 2000; t += every) assert.equal(clutch.update(seen({ gap: 0.1 }), t), false);
  }
});

test('at slow reading rates, a break in the open hand starts the wait again', () => {
  for (const between of [seen({ gap: 0.4 }), null]) {
    const clutch = new PinchClutch();
    clutch.update(seen({ gap: 1 }), 0);
    clutch.update(between, 200);
    clutch.update(seen({ gap: 1 }), 400);
    for (let t = 600; t <= 1200; t += 200) assert.equal(clutch.update(seen({ gap: 0.1 }), t), false);
  }
});

// Readings every `every` ms: takes hold at x 0.3, moves the pinch `by` in one reading, then rests there.
function stillHeldAfterMoving(every, by) {
  const manipulator = new Manipulator();
  let t = 0;
  const read = (hands) => manipulator.update(hands, (t += every), picture);
  while (t < 1200) read([open({ x: 0.3 })]);
  while (t < 2400) read([pinched({ x: 0.3 })]);
  let grabbed = 0;
  while (t < 3600) grabbed = read([pinched({ x: 0.3 + by })]).grabbed;
  return grabbed;
}

test('at slow reading rates, a quick drag is still the same hand', () => {
  // The same speed covers more of the picture the longer it is between readings.
  assert.equal(stillHeldAfterMoving(200, 0.25), 1);
  assert.equal(stillHeldAfterMoving(400, 0.35), 1);
});

test('but not across any distance, and not at normal speed', () => {
  assert.equal(stillHeldAfterMoving(400, 0.6), 0);
  assert.equal(stillHeldAfterMoving(33, 0.25), 0);
});
