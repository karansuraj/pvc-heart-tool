import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frameGate } from '../../src/tracking/tracker.ts';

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
