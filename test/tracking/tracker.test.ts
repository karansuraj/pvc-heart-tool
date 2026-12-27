import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frameGate, startTracker } from '../../src/tracking/tracker.ts';

// Stands in for a <video> playing a camera stream: the clock runs continuously,
// while new pictures arrive only when the browser says so.
function fakeVideo() {
  let callback = null;
  return {
    currentTime: 0,
    requestVideoFrameCallback(next) { callback = next; },
    deliverFrame() { callback(); },
  };
}

test('frameGate opens once per delivered picture, however far the clock has moved', () => {
  const video = fakeVideo();
  const isNewFrame = frameGate(video);
  assert.equal(isNewFrame(), false);

  video.deliverFrame();
  video.currentTime = 0.008;
  assert.equal(isNewFrame(), true);
  video.currentTime = 0.016;
  assert.equal(isNewFrame(), false);

  video.deliverFrame();
  assert.equal(isNewFrame(), true);
});

test('frameGate falls back to the clock where frame callbacks are missing', () => {
  const video = { currentTime: 1 };
  const isNewFrame = frameGate(video);
  assert.equal(isNewFrame(), true);
  assert.equal(isNewFrame(), false);
  video.currentTime = 1.033;
  assert.equal(isNewFrame(), true);
});

// Stands in for the camera: each request waits until the test grants it.
function fakeCamera() {
  const requests = [];
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: () => new Promise((resolve) => requests.push(resolve)) } },
  });
  const video = { srcObject: null, currentTime: 0, play: async () => {} };
  const grant = (i) => {
    const track = { live: true, stop() { this.live = false; } };
    requests[i]({ getTracks: () => [track] });
    return track;
  };
  return { video, grant };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

// [order the requests are granted in, whether one is dealt with before the next is granted]
for (const [order, apart] of [[[0, 1], true], [[0, 1], false], [[1, 0], true]]) {
  const how = apart ? `granted ${order.join(' then ')}` : 'both granted at once';
  test(`a start overtaken by another leaves no camera running (${how})`, async () => {
    const { video, grant } = fakeCamera();
    const first = startTracker(video).then((tracker) => tracker.stop(), () => {});
    const second = startTracker(video);
    const tracks = [];
    for (const i of order) {
      tracks[i] = grant(i);
      if (apart) await settle();
    }
    await first;
    const tracker = await second;
    assert.equal(tracks[0].live, false, 'the overtaken camera is still on');
    assert.equal(tracks[1].live, true, 'the wanted camera was switched off');
    tracker.stop();
    assert.equal(tracks[1].live, false);
    assert.equal(video.srcObject, null);
  });
}

test('reading from a camera that has gone away fails instead of freezing', async () => {
  const { video, grant } = fakeCamera();
  const starting = startTracker(video);
  const track = grant(0);
  const tracker = await starting;
  assert.equal(tracker.read(), undefined);
  track.readyState = 'ended';
  assert.throws(() => tracker.read(), /disconnected/);
});
