import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TrackingSession, type Frame } from '../../src/tracking/session.ts';
import type { Reading } from '../../src/tracking/tracker.ts';

const video = { videoWidth: 1280, videoHeight: 720 } as HTMLVideoElement;

// Two irises about 60 cm from a camera with the default field of view.
const face = (x: number, y = 0.5) => [{ x: x - 0.0412, y, z: 0 }, { x: x + 0.0412, y, z: 0 }];

function hand(x: number, gap: number) {
  const at = (distance: number) => ({ x, y: 0.5 - distance, z: 0 });
  const points = Array.from({ length: 21 }, () => at(0.1));
  points[0] = at(0);
  points[8] = at(0.18);
  points[4] = { ...at(0.18), x: x + gap * 0.1 };
  for (const [tip, middle] of [[12, 10], [16, 14], [20, 18]]) {
    points[middle] = at(0.14);
    points[tip] = at(0.2);
  }
  return points;
}

function setup({ fail = '', failModel = false } = {}) {
  const store = new Map<string, string>();
  const camera = { reading: { eyes: null, hands: null } as Reading, hands: false, stopped: false, broken: '' };
  const screen = { name: 'laptop', width: 1512, height: 982 };
  const session = new TrackingSession({
    storage: {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => void store.set(key, value),
      removeItem: (key) => void store.delete(key),
    },
    screen: () => screen,
    startTracker: async () => {
      if (fail) throw new Error(fail);
      return {
        setHands: async (on) => {
          if (failModel) throw new Error('model blocked');
          camera.hands = on;
        },
        read: () => {
          if (camera.broken) throw new Error(camera.broken);
          return camera.reading;
        },
        stop: () => { camera.stopped = true; },
      };
    },
  });
  let time = 0;
  // Runs the draw loop for a while and returns the last frame.
  const run = (seconds: number, reading?: Reading) => {
    if (reading) camera.reading = reading;
    let frame!: Frame;
    for (let i = 0; i < seconds * 30; i++) frame = session.tick((time += 1 / 30), 1 / 30);
    return frame;
  };
  const startHead = async () => {
    await session.start(video);
    await session.setMode('head');
  };
  return { session, camera, screen, run, startHead };
}

const looking = (x: number, y?: number): Reading => ({ eyes: face(x, y), hands: null });
const showing = (x: number, gap: number): Reading => ({ eyes: undefined, hands: [hand(x, gap)] });

test('nothing moves before tracking is turned on', () => {
  const { run } = setup();
  assert.deepEqual(run(1).head, { x: 0, y: 0, z: 0 });
});

test('wherever the head starts counts as rest, and moving from there shifts the view', async () => {
  const { run, startHead } = setup();
  await startHead();

  const rest = run(2, looking(0.3, 0.4));
  assert.ok(Math.hypot(rest.head.x, rest.head.y, rest.head.z) < 0.5, JSON.stringify(rest.head));
  assert.ok(Math.abs(rest.restDistance - 60) < 2, `got ${rest.restDistance}`);

  // Toward smaller x in the unmirrored picture is the viewer's right; larger y is down.
  const moved = run(2, looking(0.2, 0.5));
  assert.ok(moved.head.x > 4 && moved.head.y < -2, JSON.stringify(moved.head));
});

test('recentring makes the present head position the new rest', async () => {
  const { session, run, startHead } = setup();
  await startHead();
  run(2, looking(0.5));
  run(2, looking(0.3));

  session.recenter();

  assert.ok(Math.abs(run(2).head.x) < 0.5);
});

test('hand mode turns the model and returns the view to rest, ignoring the face', async () => {
  const { session, camera, run, startHead } = setup();
  await startHead();
  run(2, looking(0.5));
  run(2, looking(0.3));

  await session.setMode('hands');
  assert.equal(camera.hands, true);
  run(1, showing(0.5, 1));
  run(1, showing(0.5, 0.1));
  const turned = run(1 / 30, showing(0.45, 0.1));

  assert.equal(turned.move?.grabbed, 1);
  assert.ok(turned.move.yaw > 0);
  assert.ok(Math.abs(turned.head.x) < 0.1, `got ${turned.head.x}`);
  assert.equal(session.getState().held, true);
});

test('turning tracking off releases the camera and eases the view back', async () => {
  const { session, camera, run, startHead } = setup();
  await startHead();
  run(2, looking(0.5));
  run(2, looking(0.3));

  session.stop();

  assert.equal(camera.stopped, true);
  assert.equal(session.getState().running, false);
  const next = run(1 / 30);
  assert.ok(next.head.x > 1, 'eases rather than jumps');
  assert.ok(Math.abs(run(2).head.x) < 0.1);
});

test('a camera that cannot start is reported and leaves tracking off', async () => {
  const { session } = setup({ fail: 'Permission denied' });

  await session.start(video);

  assert.equal(session.getState().running, false);
  assert.equal(session.getState().starting, false);
  assert.match(session.getState().status, /Permission denied/);
});

test('losing the face says so', async () => {
  const { session, run, startHead } = setup();
  await startHead();
  run(2, looking(0.5));

  run(1, { eyes: null, hands: null });

  assert.match(session.getState().warning, /can’t see your face/);
});

test('calibrating solves the camera from the typed distances', async () => {
  const { session, run, startHead } = setup();
  await startHead();
  session.changeSetting('eyeDistance', 70);
  run(2, looking(0.5));

  session.calibrate();

  // The face looks nearer than it really is, so the lens is narrower than assumed.
  const { settings, status } = session.getState();
  assert.ok(settings.hfovDeg < 65, `got ${settings.hfovDeg}`);
  assert.match(status, /Calibrated/);
});

test('settings belong to the screen the window is on', async () => {
  const { session, screen, run } = setup();
  session.changeSetting('diagonalInches', 27);

  screen.name = 'monitor';
  run(0.1);

  assert.equal(session.getState().screenName, 'monitor');
  assert.equal(session.getState().settings.diagonalInches, 14);
});

test('turning tracking on starts hand control, with head tracking there to choose', async () => {
  const { session, camera } = setup();

  await session.start(video);

  assert.equal(session.getState().mode, 'hands');
  assert.equal(camera.hands, true);

  await session.setMode('head');
  session.stop();
  await session.start(video);
  assert.equal(session.getState().mode, 'head', 'your choice is remembered');
});

test('a tracking model that will not load turns the camera off and says why', async () => {
  const { session, camera } = setup({ failModel: true });

  await session.start(video);

  assert.equal(session.getState().running, false);
  assert.equal(camera.stopped, true);
  assert.match(session.getState().status, /hand control.*model blocked/);
});

test('the latest hand points are kept for the preview, and dropped when tracking stops', async () => {
  const { session, run } = setup();
  await session.start(video);
  assert.deepEqual(session.hands, []);

  run(0.1, showing(0.5, 1));
  assert.equal(session.hands.length, 1);

  session.stop();
  assert.deepEqual(session.hands, []);
});

test('the direction line says how to get ready, then that a pinch will grab', async () => {
  const { session, run } = setup();
  await session.start(video);
  run(0.1, showing(0.5, 0.45));
  assert.match(session.getState().grab, /hold up an open hand/i);
  run(1, showing(0.5, 1));
  assert.match(session.getState().grab, /ready.*pinch/i);
});

test('a hand that stays partly out of view is asked to move back, a brief one is not', async () => {
  const { session, run } = setup();
  await session.start(video);
  run(1, showing(0.5, 1));

  run(0.2, showing(0.999, 1));
  assert.doesNotMatch(session.getState().grab, /move back/i);

  run(1, showing(0.999, 1));
  assert.match(session.getState().grab, /out of view.*move back/i);

  run(0.2, showing(0.5, 1));
  assert.doesNotMatch(session.getState().grab, /move back/i);
});

test('a failure while reading the camera turns tracking off and says so, without breaking the draw loop', async () => {
  const { session, camera, run } = setup();
  await session.start(video);
  camera.broken = 'the camera disconnected';
  assert.doesNotThrow(() => run(0.2));
  assert.equal(session.getState().running, false);
  assert.equal(camera.stopped, true);
  assert.match(session.getState().status, /stopped: the camera disconnected\. Turn it on again/i);
});

test('a download that fails without a message still says what went wrong', async () => {
  // MediaPipe rejects with a DOM event, not an Error, when its files are blocked.
  const session = new TrackingSession({
    storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    screen: () => ({ name: 'a', width: 1, height: 1 }),
    startTracker: async () => ({
      setHands: () => Promise.reject({ type: 'error' }),
      read: () => undefined,
      stop: () => {},
    }),
  });
  await session.start(video);
  assert.match(session.getState().status, /could not start hand control.*connection/i);
});

test('a late failure from the mode you left does not stop the one you are in', async () => {
  let fail;
  const session = new TrackingSession({
    storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    screen: () => ({ name: 'a', width: 1, height: 1 }),
    startTracker: async () => ({
      setHands: (on) => (on ? new Promise((_, reject) => { fail = reject; }) : Promise.resolve()),
      read: () => undefined,
      stop: () => {},
    }),
  });
  void session.start(video);
  await new Promise((resolve) => setImmediate(resolve));
  await session.setMode('head');
  fail(new Error('hand model blocked'));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(session.getState().running, true);
  assert.equal(session.getState().mode, 'head');
});
