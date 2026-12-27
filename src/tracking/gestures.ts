// Pinch-to-grab hand control. Nothing moves the model unless a pinch has hold of it.
// One hand turns it freely; two hands zoom and steer, or move it when they travel together.
import { approach, OneEuroFilter, type Picture, type Vec3 } from './geometry.ts';

const PINCH = 0.3; // thumb-index gap, relative to palm size, that starts a pinch
const RELEASE = 0.45; // wider than PINCH so a grip does not flicker
const OPEN = 0.6;
const ARM_MS = 1000; // an open hand must have been seen this recently
const HOLD_MS = 150; // and the pinch held this long
const DROPOUT_MS = 500; // tracking may blink this long without letting go
const RELEASE_MS = 150; // the fingers must stay open this long to count as letting go

const TURN_GAIN = 3 * Math.PI; // radians per picture width of hand travel
const MAX_STEP = 0.15; // larger moves between two frames are tracking jumps
// After two hands, one must hold on alone this long before it turns the model, so that
// letting go with both, never quite at once, leaves the model where it was.
const HANDOFF_MS = 300;
// Hands drift as they start to let go of a zoom, so this much of it is taken back.
const REWIND_MS = 150;
const TYPICAL_PALM = 0.1; // wrist to knuckle, in picture widths, at arm's length
// A hand partly out of the picture is read 2 to 3 times more shakily (measured on recordings),
// so only this share of each new position is taken from it.
const CLIPPED_FOLLOW = 0.5;
const EDGE = 0.005; // of the picture: a point this close to the border, or past it, is cut off
// Two hands either move together (their midpoint travels) or zoom and steer (the line between
// them changes). Recent movement decides how much of each to pass on, blending from one to the
// other. These are how far (picture widths, within the window) either must go to take over.
const MOVE_START = 0.02;
const RESHAPE_START = 0.012;
const INTENT_WINDOW_MS = 200;
const BLEND_SECONDS = 0.08;
const MOVE_GAIN = 1.5; // screen heights per picture width of hand travel

export interface Point {
  x: number;
  y: number;
}

export interface HandMeasure {
  pinchRatio: number;
  open: boolean;
  knuckle: Point;
  palm: number;
  wrist: Point;
  /** Part of the hand is outside the camera's picture. */
  clipped: boolean;
}

/**
 * One frame's worth of movement. Angles are radians about the screen's up, right and outward
 * axes; panX and panY shift the picture right and up, in screen heights.
 */
export interface Move {
  grabbed: number;
  yaw: number;
  pitch: number;
  roll: number;
  zoom: number;
  panX: number;
  panY: number;
}

const none = (grabbed: number): Move => ({ grabbed, yaw: 0, pitch: 0, roll: 0, zoom: 1, panX: 0, panY: 0 });
const dragFilter = () => new OneEuroFilter({ minCutoff: 1.5, beta: 4 });
const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
// Travel is measured in hand sizes, so distance from the camera does not change the feel.
const handScale = (palm: number) => Math.max(0.5, Math.min(2.5, TYPICAL_PALM / palm));

// landmarks: the 21 normalised points of one hand. The tracker's separate 3D "world"
// estimate is deliberately not used: on recordings from a camera beside the screen it
// ran pinched and open hands together, while these points kept them well apart.
export function measureHand(landmarks: Vec3[], { width, height }: Picture): HandMeasure {
  const distance = (a: number, b: number) => Math.hypot(
    (landmarks[a].x - landmarks[b].x) * width,
    (landmarks[a].y - landmarks[b].y) * height,
    (landmarks[a].z - landmarks[b].z) * width,
  );
  const [wrist, knuckle] = [0, 9].map((i) => landmarks[i]);
  const pinchRatio = distance(4, 8) / distance(0, 9);
  // Middle, ring and little finger: stretched out when the tip is well beyond the middle joint.
  const extended = [[12, 10], [16, 14], [20, 18]]
    .filter(([tip, joint]) => distance(0, tip) > 1.1 * distance(0, joint)).length;
  return {
    pinchRatio,
    open: pinchRatio > OPEN && extended >= 2,
    // Movement follows this: unlike the fingertips, it stays put when the pinch opens.
    knuckle: { x: knuckle.x, y: knuckle.y },
    // Apparent size, which shrinks as the hand gets farther from the camera.
    palm: Math.hypot(knuckle.x - wrist.x, ((knuckle.y - wrist.y) * height) / width),
    wrist: { x: wrist.x, y: wrist.y },
    clipped: landmarks.some(({ x, y }) => x < EDGE || x > 1 - EDGE || y < EDGE || y > 1 - EDGE),
  };
}

export class PinchClutch {
  engaged = false;
  byKey = false;
  openAt = -Infinity;
  pinchAt: number | null = null;
  openingAt: number | null = null; // set while the fingers are apart but the grip has not yet let go
  seenAt = -Infinity;

  update(hand: HandMeasure | null, timeMs: number, keyHeld = false): boolean {
    if (keyHeld && hand) {
      this.seenAt = timeMs;
      this.openingAt = null;
      this.byKey = this.engaged = true;
      return true;
    }
    if (this.byKey && !keyHeld) return this.release();
    if (!hand) {
      if (this.engaged && timeMs - this.seenAt <= DROPOUT_MS) return true;
      return this.release();
    }
    this.seenAt = timeMs;
    if (hand.open) this.openAt = timeMs;
    if (this.engaged) {
      if (hand.pinchRatio <= RELEASE) this.openingAt = null;
      else this.openingAt ??= timeMs;
      return this.openingAt !== null && timeMs - this.openingAt >= RELEASE_MS ? this.release() : true;
    }
    if (hand.pinchRatio >= PINCH) {
      this.pinchAt = null;
      return false;
    }
    if (this.pinchAt === null && timeMs - this.openAt <= ARM_MS) this.pinchAt = timeMs;
    this.engaged = this.pinchAt !== null && timeMs - this.pinchAt >= HOLD_MS;
    return this.engaged;
  }

  release(): false {
    this.engaged = this.byKey = false;
    this.pinchAt = this.openingAt = null;
    return false;
  }
}

interface Drag {
  i: number;
  raw: Point | null;
  smooth: Point | null;
  filters: { x: OneEuroFilter; y: OneEuroFilter } | null;
  palm: number;
}

interface Slot {
  clutch: PinchClutch;
  wrist: Point | null;
  knuckle: Point | null;
}

// Turns the hands seen in each camera frame into model movements.
export class Manipulator {
  /** A hand that has hold (or, with no grip, the raised hand) is partly out of the picture. */
  clipped = false;
  private slots: Slot[] = [0, 1].map(() => ({ clutch: new PinchClutch(), wrist: null, knuckle: null }));
  private drag: Drag | null = null; // one-handed grip
  private pair: Point[] | null = null; // where the two gripping hands were last frame
  private bothAt = -Infinity; // when two hands last had hold
  private steered: (Pick<Move, 'roll' | 'zoom' | 'panX' | 'panY'> & { t: number })[] = []; // recent two-handed movement
  private shifting = 0; // share of this two-handed grip's movement that shifts the model, 0 to 1
  private travelled: { t: number; mid: Point; span: Point }[] = [];

  // keyHeld grips the raised hand without a pinch.
  update(hands: Vec3[][], timeMs: number, size: Picture, { keyHeld = false } = {}): Move {
    const assigned = this.assign(hands.map((h) => measureHand(h, size)));
    // Only the highest hand: the other is likely the one on the keyboard.
    const raised = assigned.filter((h) => h !== null).sort((a, b) => a.wrist.y - b.wrist.y)[0];
    this.slots.forEach((slot, i) => {
      const hand = assigned[i];
      if (hand) {
        slot.wrist = hand.wrist;
        const last = slot.knuckle;
        if (hand.clipped && last) {
          hand.knuckle = {
            x: last.x + (hand.knuckle.x - last.x) * CLIPPED_FOLLOW,
            y: last.y + (hand.knuckle.y - last.y) * CLIPPED_FOLLOW,
          };
        }
      }
      slot.knuckle = hand?.knuckle ?? null;
      slot.clutch.update(hand, timeMs, keyHeld && hand !== null && hand === raised);
    });
    const holding = [0, 1].filter((i) => this.slots[i].clutch.engaged);
    const aspect = size.height / size.width;
    this.clipped = holding.length ? holding.some((i) => assigned[i]?.clipped) : Boolean(raised?.clipped);

    if (holding.length === 2) {
      this.bothAt = timeMs;
      return this.steer(assigned, aspect, timeMs);
    }
    // One or both hands have just let go, or this was never a two-handed grip.
    const undo = this.rewind();
    this.shifting = 0;
    this.travelled = [];
    const move = this.single(holding, assigned, timeMs, aspect);
    return { ...move, roll: move.roll + undo.roll, zoom: move.zoom * undo.zoom, panX: undo.panX, panY: undo.panY };
  }

  private single(holding: number[], assigned: (HandMeasure | null)[], timeMs: number, aspect: number): Move {
    this.pair = null;
    if (holding.length === 0) {
      this.drag = null;
      return none(0);
    }
    if (timeMs - this.bothAt < HANDOFF_MS) return none(1);
    return this.turn(holding[0], assigned[holding[0]], timeMs, aspect);
  }

  private turn(i: number, hand: HandMeasure | null, timeMs: number, aspect: number): Move {
    if (this.drag?.i !== i) this.drag = { i, raw: null, smooth: null, filters: null, palm: 0 };
    const drag = this.drag;
    if (!hand) return none(1);

    const raw = { x: hand.knuckle.x, y: hand.knuckle.y * aspect };
    const jumped = drag.raw !== null && Math.hypot(raw.x - drag.raw.x, raw.y - drag.raw.y) > MAX_STEP;
    if (!drag.filters || jumped) drag.filters = { x: dragFilter(), y: dragFilter() };
    drag.raw = raw;
    drag.palm = drag.palm ? 0.9 * drag.palm + 0.1 * hand.palm : hand.palm;
    const scale = handScale(drag.palm);
    const smooth = {
      x: drag.filters.x.filter(raw.x, timeMs / 1000),
      y: drag.filters.y.filter(raw.y, timeMs / 1000),
    };
    const last = drag.smooth;
    drag.smooth = smooth;
    if (!last || jumped) return none(1);

    const move = none(1);
    // The picture is unmirrored, so the viewer's right is toward smaller x.
    move.yaw = -(smooth.x - last.x) * scale * TURN_GAIN + 0;
    move.pitch = (smooth.y - last.y) * scale * TURN_GAIN + 0;
    return move;
  }

  // The opposite of the two-handed movement made just before it stopped.
  private rewind() {
    const last = this.steered.at(-1);
    const drift = last ? this.steered.filter((m) => last.t - m.t < REWIND_MS) : [];
    this.steered = [];
    return {
      roll: drift.reduce((sum, m) => sum - m.roll, 0),
      zoom: drift.reduce((product, m) => product / m.zoom, 1),
      panX: drift.reduce((sum, m) => sum - m.panX, 0),
      panY: drift.reduce((sum, m) => sum - m.panY, 0),
    };
  }

  private steer([first, second]: (HandMeasure | null)[], aspect: number, timeMs: number): Move {
    this.drag = null;
    const before = this.pair;
    // Nothing moves while either hand is letting go: opening the fingers shifts it.
    const letting = this.slots.some((slot) => slot.clutch.openingAt !== null);
    this.pair = first && second && !letting ? [first.knuckle, second.knuckle] : null;
    if (!before || !this.pair) return none(2);
    const moved = this.pair.map((p, k) => Math.hypot(p.x - before[k].x, (p.y - before[k].y) * aspect));
    if (moved.some((d) => d > MAX_STEP)) return none(2);

    const span = ([a, b]: Point[]) => ({ x: b.x - a.x, y: (b.y - a.y) * aspect });
    const middle = ([a, b]: Point[]) => ({ x: (a.x + b.x) / 2, y: ((a.y + b.y) / 2) * aspect });
    const scale = handScale((first!.palm + second!.palm) / 2);
    const now = span(this.pair);
    const then = span(before);
    const share = this.shiftShare(timeMs, middle(this.pair), now, scale);
    const move = none(2);
    // The picture is unmirrored, and its y runs downward.
    move.panX = -(middle(this.pair).x - middle(before).x) * scale * MOVE_GAIN * share + 0;
    move.panY = -(middle(this.pair).y - middle(before).y) * scale * MOVE_GAIN * share + 0;
    move.roll = wrapAngle(Math.atan2(now.y, now.x) - Math.atan2(then.y, then.x)) * (1 - share) + 0;
    move.zoom = (Math.hypot(now.x, now.y) / Math.hypot(then.x, then.y)) ** (1 - share);
    const { roll, zoom, panX, panY } = move;
    this.steered = [...this.steered.slice(-9), { t: timeMs, roll, zoom, panX, panY }];
    return move;
  }

  private shiftShare(timeMs: number, mid: Point, span: Point, scale: number) {
    const since = this.travelled.at(-1)?.t ?? timeMs;
    this.travelled = [...this.travelled.filter((s) => timeMs - s.t <= INTENT_WINDOW_MS), { t: timeMs, mid, span }];
    const from = this.travelled[0];
    const travel = Math.hypot(mid.x - from.mid.x, mid.y - from.mid.y);
    const reshaped = Math.hypot(span.x - from.span.x, span.y - from.span.y);
    // With one hand still and the other moving, the midpoint goes half as far as the line changes
    // (0.33 of the total), which must count as zooming or steering.
    const together = travel / (travel + reshaped || 1);
    const wanted = Math.max(0, Math.min(1, (together - 0.4) / 0.25));
    // Hands that are nearly still say nothing new, so the last answer stands.
    const enough = wanted > this.shifting ? travel * scale > MOVE_START : reshaped * scale > RESHAPE_START;
    if (enough) this.shifting = approach(this.shifting, wanted, (timeMs - since) / 1000, BLEND_SECONDS);
    return this.shifting;
  }

  // Keeps each hand with the same clutch from frame to frame, by nearest wrist.
  private assign(hands: HandMeasure[]): (HandMeasure | null)[] {
    const assigned: (HandMeasure | null)[] = [null, null];
    const pairs: { i: number; j: number; gap: number }[] = [];
    this.slots.forEach((slot, i) => hands.forEach((hand, j) => {
      const gap = slot.wrist ? Math.hypot(hand.wrist.x - slot.wrist.x, hand.wrist.y - slot.wrist.y) : 10;
      pairs.push({ i, j, gap });
    }));
    const used = new Set<number>();
    for (const { i, j } of pairs.sort((a, b) => a.gap - b.gap)) {
      if (assigned[i] || used.has(j)) continue;
      assigned[i] = hands[j];
      used.add(j);
    }
    return assigned;
  }
}

// Follows the head, or sits at a fixed viewpoint while one is given, easing between
// the two so the picture never jumps.
export class ViewHold {
  private shown: Vec3 | null = null;
  private wasFixed = false;
  private settling = 0;

  update(live: Vec3, fixed: Vec3 | null, dtSeconds: number): Vec3 {
    const target = fixed ?? live;
    if (Boolean(fixed) !== this.wasFixed) {
      this.wasFixed = Boolean(fixed);
      this.settling = 0.6;
    }
    if (this.shown && this.settling > 0) {
      this.settling -= dtSeconds;
      this.shown = {
        x: approach(this.shown.x, target.x, dtSeconds, 0.12),
        y: approach(this.shown.y, target.y, dtSeconds, 0.12),
        z: approach(this.shown.z, target.z, dtSeconds, 0.12),
      };
    } else {
      this.shown = { ...target };
    }
    return this.shown;
  }
}
