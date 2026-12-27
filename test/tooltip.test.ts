import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeTip } from '../src/components/placeTip.ts';

const window = { width: 1000, height: 800 };
const size = { width: 120, height: 24 };
const button = (left: number, top: number) => ({ left, top, width: 36, height: 36, right: left + 36, bottom: top + 36 });

test('a tip for the left toolbar sits beside the button, level with it', () => {
  assert.deepEqual(placeTip(button(12, 400), size, window), { left: 56, top: 406 });
});

test('elsewhere a tip sits centred above the button', () => {
  assert.deepEqual(placeTip(button(500, 400), size, window), { left: 458, top: 368 });
});

test('with no room above, the tip goes below', () => {
  assert.deepEqual(placeTip(button(500, 10), size, window), { left: 458, top: 54 });
});

test('a tip never leaves the window', () => {
  assert.deepEqual(placeTip(button(960, 400), size, window), { left: 872, top: 368 });
});
