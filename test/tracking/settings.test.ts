import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadProfile, saveProfile, markMounted, resetScreen, safeStorage } from '../../src/tracking/settings.ts';

function fakeStorage(entries = {}) {
  const map = new Map(Object.entries(entries).map(([k, v]) => [k, JSON.stringify(v)]));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    key: (i) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
  };
}

test('camera values calibrated on the laptop apply on the monitor, screen values do not', () => {
  const storage = fakeStorage();
  const laptop = loadProfile(storage, 'laptop').settings;
  saveProfile(storage, 'laptop', { ...laptop, hfovDeg: 54, ipdCm: 6.1, diagonalInches: 14 });

  const monitor = loadProfile(storage, 'monitor').settings;

  assert.equal(monitor.hfovDeg, 54);
  assert.equal(monitor.ipdCm, 6.1);
  saveProfile(storage, 'monitor', { ...monitor, diagonalInches: 27 });
  assert.equal(loadProfile(storage, 'laptop').settings.diagonalInches, 14);
});

test('a new screen assumes the camera is elsewhere once it is known to be on another screen', () => {
  const storage = fakeStorage();
  assert.equal(loadProfile(storage, 'monitor').settings.cameraMode, 'mounted');

  markMounted(storage, 'laptop');

  assert.equal(loadProfile(storage, 'monitor').settings.cameraMode, 'separate');
  assert.equal(loadProfile(storage, 'laptop').settings.cameraMode, 'mounted');
  assert.equal(loadProfile(storage, 'monitor').cameraKnown, true);
});

test('resetting a screen keeps the camera calibration', () => {
  const storage = fakeStorage();
  saveProfile(storage, 'monitor', { ...loadProfile(storage, 'monitor').settings, hfovDeg: 54, diagonalInches: 27 });

  resetScreen(storage, 'monitor');

  const after = loadProfile(storage, 'monitor');
  assert.equal(after.isNew, true);
  assert.equal(after.settings.diagonalInches, 14);
  assert.equal(after.settings.hfovDeg, 54);
});

test('two identical monitors keep separate calibrations', () => {
  const storage = fakeStorage();
  const left = loadProfile(storage, '2560x1440 at -2560,0').settings;
  saveProfile(storage, '2560x1440 at -2560,0', { ...left, cameraRight: 60 });

  assert.equal(loadProfile(storage, '2560x1440 at 1512,0').settings.cameraRight, 0);
});

test('a browser that blocks site data gets defaults and remembers for this visit only', () => {
  const storage = safeStorage(() => { throw new Error('SecurityError'); });
  assert.equal(loadProfile(storage, 'a').isNew, true);
  storage.setItem('key', 'value');
  assert.equal(storage.getItem('key'), 'value');
  storage.removeItem('key');
  assert.equal(storage.getItem('key'), null);
});

test('storage that refuses writes does not throw', () => {
  const full = safeStorage(() => ({
    getItem: () => null,
    setItem: () => { throw new Error('QuotaExceededError'); },
    removeItem: () => {},
  }));
  assert.doesNotThrow(() => full.setItem('key', 'value'));
  assert.equal(full.getItem('key'), 'value');
});
