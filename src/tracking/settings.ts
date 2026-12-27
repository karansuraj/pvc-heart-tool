// What is stored where: things about a screen are kept per screen; things about the
// camera (and your eyes) are kept once and shared by every screen.

const SCREEN_PREFIX = 'pvc-tracking:v1:';
const CAMERA_KEY = 'pvc-tracking:camera';

export interface Settings {
  cameraMode: 'mounted' | 'separate';
  diagonalInches: number;
  cameraRight: number;
  cameraUp: number;
  cameraForward: number;
  eyeDistance: number;
  eyeHeight: number;
  yawDeg: number;
  pitchDeg: number;
  hfovDeg: number;
  ipdCm: number;
}

export type SettingsStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const SCREEN_DEFAULTS = {
  diagonalInches: 14, cameraRight: 0, cameraUp: 0, cameraForward: 0,
  eyeDistance: 60, eyeHeight: 15, yawDeg: 0, pitchDeg: 0,
};
// mountedScreen: the screen the camera is physically attached to, once known.
const CAMERA_DEFAULTS = { hfovDeg: 65, ipdCm: 6.3, mountedScreen: null as string | null };

/**
 * The browser's storage where it works, this visit's memory where it does not. Browsers that
 * block site data throw on merely reaching for storage, which would blank the whole page.
 */
export function safeStorage(open: () => SettingsStorage): SettingsStorage {
  const unsaved = new Map<string, string | null>();
  const write = (key: string, value: string | null) => {
    try {
      if (value === null) open().removeItem(key);
      else open().setItem(key, value);
      unsaved.delete(key);
    } catch {
      unsaved.set(key, value);
    }
  };
  return {
    getItem(key) {
      if (unsaved.has(key)) return unsaved.get(key) ?? null;
      try {
        return open().getItem(key);
      } catch {
        return null;
      }
    },
    setItem: (key, value) => write(key, value),
    removeItem: (key) => write(key, null),
  };
}

function read(storage: SettingsStorage, key: string) {
  try {
    return JSON.parse(storage.getItem(key) ?? 'null');
  } catch {
    return null; // A damaged entry just means starting from the defaults.
  }
}

const readCamera = (storage: SettingsStorage): typeof CAMERA_DEFAULTS =>
  ({ ...CAMERA_DEFAULTS, ...read(storage, CAMERA_KEY) });

export function loadProfile(storage: SettingsStorage, screen: string) {
  const camera = readCamera(storage);
  const saved = read(storage, SCREEN_PREFIX + screen);
  const elsewhere = camera.mountedScreen !== null && camera.mountedScreen !== screen;
  const settings: Settings = {
    ...SCREEN_DEFAULTS,
    cameraMode: elsewhere ? 'separate' : 'mounted',
    ...saved,
    hfovDeg: camera.hfovDeg,
    ipdCm: camera.ipdCm,
  };
  return { settings, cameraKnown: camera.mountedScreen !== null, isNew: !saved };
}

export function saveProfile(storage: SettingsStorage, screen: string, { hfovDeg, ipdCm, ...screenSettings }: Settings) {
  storage.setItem(CAMERA_KEY, JSON.stringify({ ...readCamera(storage), hfovDeg, ipdCm }));
  storage.setItem(SCREEN_PREFIX + screen, JSON.stringify(screenSettings));
}

export function markMounted(storage: SettingsStorage, screen: string) {
  storage.setItem(CAMERA_KEY, JSON.stringify({ ...readCamera(storage), mountedScreen: screen }));
}

export function resetScreen(storage: SettingsStorage, screen: string) {
  storage.removeItem(SCREEN_PREFIX + screen);
}
