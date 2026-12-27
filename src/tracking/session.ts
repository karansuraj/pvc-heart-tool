// Holds everything about head and hand tracking that is not drawing: the camera, the
// smoothing, calibration and what to tell the user. The viewer calls tick() once per
// drawn frame.
import {
  approach, calibrate, coast, glide, headInCamera, cameraToScreen, nearFrameEdge, screenSizeCm,
  OneEuroFilter, type Vec3,
} from './geometry.ts';
import { Manipulator, ViewHold, type Cue, type Move } from './gestures.ts';
import {
  loadProfile, markMounted, resetScreen, saveProfile, type Settings, type SettingsStorage,
} from './settings.ts';
import type { Tracker } from './tracker.ts';

export type Mode = 'head' | 'hands';

export interface SessionState {
  running: boolean;
  starting: boolean;
  mode: Mode;
  status: string;
  /** Shown over the viewer when the face is leaving, or has left, the picture. */
  warning: string;
  /** Shown over the viewer in hand mode: what the hands are doing. */
  grab: string;
  held: boolean;
  settings: Settings;
  screenName: string;
}

export interface Frame {
  /** How far the eyes are from where they rest, in cm: right, up, toward the viewer. */
  head: Vec3;
  restDistance: number;
  /** A hand movement, on frames where the camera delivered one. */
  move: Move | null;
}

export interface ScreenInfo {
  name: string;
  width: number;
  height: number;
}

export interface SessionDependencies {
  storage: SettingsStorage;
  screen: () => ScreenInfo;
  startTracker: (video: HTMLVideoElement, deviceId?: string) => Promise<Tracker>;
}

// Not everything thrown is an Error: MediaPipe rejects with a bare event when a download fails.
const reason = (error: unknown, otherwise: string) =>
  (error instanceof Error && error.message) || otherwise;

const CUES: Record<Cue, string> = {
  none: 'Show a hand to the camera',
  show: 'Hold up an open hand to get ready',
  ready: 'Ready: pinch to grab',
  open: 'Open your hand, then pinch to grab',
  fist: 'Pinch with your index finger out, not a fist',
};
const AXES = ['x', 'y', 'z'] as const;
const ZERO: Vec3 = { x: 0, y: 0, z: 0 };
const POSITIVE: (keyof Settings)[] = ['diagonalInches', 'eyeDistance', 'hfovDeg', 'ipdCm'];
const SETTLE_SECONDS = 0.5; // a new face must be steady this long before it sets the rest position
const DEFAULT_DISTANCE = 60;

// Depth is far noisier than sideways position, so it gets heavier smoothing.
const headFilters = () => ({
  x: new OneEuroFilter({ minCutoff: 0.8, beta: 0.04 }),
  y: new OneEuroFilter({ minCutoff: 0.8, beta: 0.04 }),
  z: new OneEuroFilter({ minCutoff: 0.3, beta: 0.02 }),
});

export class TrackingSession {
  /** Grips the raised hand without a pinch while true. */
  keyHeld = false;
  /** The hands in the latest camera picture, for the preview. Changes 30 times a second, so it is not state. */
  hands: Vec3[][] = [];
  private clippedSince: number | null = null;

  private deps: SessionDependencies;
  private listeners = new Set<() => void>();
  private state: SessionState;
  private cameraKnown: boolean; // has the camera been calibrated on the screen it sits on?

  private tracker: Tracker | null = null;
  private video: HTMLVideoElement | null = null;
  private attempt = 0; // lets a stop() during start-up win
  private manipulator = new Manipulator();
  private view = new ViewHold();

  private filters = headFilters();
  private target: Vec3 | null = null; // latest filtered camera reading
  private head: Vec3 | null = null; // eased toward target on every frame, camera frame
  private headMid: Vec3 = { ...ZERO }; // the first of the two easing stages
  private velocity: Vec3 = { ...ZERO }; // cm/s, used to glide on when the face is lost
  private recent: Vec3[] = []; // unfiltered readings from the last second or so
  private seen = false;
  private readAt = 0;
  private seenSince = 0;
  private rest: Vec3 | null = null; // where the eyes were when the view was "normal"
  private restDistance = DEFAULT_DISTANCE;

  constructor(deps: SessionDependencies) {
    this.deps = deps;
    const screenName = deps.screen().name;
    const { settings, cameraKnown } = loadProfile(deps.storage, screenName);
    this.cameraKnown = cameraKnown;
    this.state = {
      running: false, starting: false, mode: 'hands',
      status: '', warning: '', grab: '', held: false,
      settings, screenName,
    };
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  getState = () => this.state;

  async start(video: HTMLVideoElement, deviceId?: string) {
    this.stop();
    const attempt = this.attempt;
    this.video = video;
    this.set({ starting: true, status: 'Starting the camera and loading the tracker…' });
    try {
      const tracker = await this.deps.startTracker(video, deviceId);
      if (attempt !== this.attempt) return tracker.stop();
      this.tracker = tracker;
      this.set({ starting: false, running: true });
      await this.setMode(this.state.mode);
    } catch (error) {
      if (attempt !== this.attempt) return;
      console.error(error);
      this.stop();
      this.set({ status: `Could not start: ${reason(error, 'the camera could not be opened.')}` });
    }
  }

  stop() {
    this.attempt += 1;
    this.tracker?.stop();
    this.tracker = null;
    this.keyHeld = false;
    this.hands = [];
    this.manipulator = new Manipulator();
    this.clippedSince = null;
    this.resetHead();
    this.set({ running: false, starting: false, status: '', warning: '', grab: '', held: false });
  }

  async setMode(mode: Mode) {
    const tracker = this.tracker;
    this.manipulator = new Manipulator();
    this.clippedSince = null;
    this.keyHeld = false;
    this.hands = [];
    // Head tracking and hand control take turns. The rest position survives the switch.
    this.seen = false;
    this.recent = [];
    this.velocity = { ...ZERO };
    this.set({
      mode,
      warning: '',
      held: false,
      grab: tracker && mode === 'hands' ? 'Loading the hand tracker…' : '',
      status: !tracker ? this.state.status : mode === 'hands' ? '' : 'Looking for your face…',
    });
    try {
      // Each mode's model is downloaded the first time that mode is used.
      await tracker?.setHands(mode === 'hands');
    } catch (error) {
      console.error(error);
      if (tracker !== this.tracker || mode !== this.state.mode) return;
      this.stop();
      const what = mode === 'hands' ? 'hand control' : 'head tracking';
      const why = reason(error, 'the tracking files could not be downloaded. Check your connection.');
      this.set({ status: `Could not start ${what}: ${why}` });
    }
  }

  /** Make the present head position the one that shows the normal view. */
  recenter() {
    this.rest = null;
  }

  tick(timeSeconds: number, dtSeconds: number): Frame {
    if (this.deps.screen().name !== this.state.screenName) this.loadSettings();
    let move: Move | null = null;
    try {
      move = this.tracker ? this.read(timeSeconds) : null;
    } catch (error) {
      // This runs inside the draw loop: an error left to escape would stop the heart being drawn.
      console.error(error);
      this.stop();
      const why = reason(error, 'something went wrong').replace(/\.$/, '');
      this.set({ status: `Tracking stopped: ${why}. Turn it on again.` });
    }
    this.ease(dtSeconds, timeSeconds);
    const paused = !this.tracker || this.state.mode === 'hands';
    const head = this.view.update(this.offset(timeSeconds), paused ? ZERO : null, dtSeconds);
    return { head, restDistance: this.restDistance, move };
  }

  calibrate() {
    if (!this.seen || this.recent.length < 10) {
      return this.set({ status: 'No steady view of your face, so nothing changed. Try again.' });
    }
    const seen = { ...ZERO };
    for (const axis of AXES) seen[axis] = this.recent.reduce((sum, r) => sum + r[axis], 0) / this.recent.length;
    const { settings, screenName } = this.state;
    const mounted = settings.cameraMode === 'mounted';
    const solved = calibrate(seen, {
      position: this.cameraPosition(),
      eye: { x: 0, y: settings.eyeHeight, z: settings.eyeDistance },
      mounted,
      hfovDeg: settings.hfovDeg,
      // The camera's own screen gives the trustworthy field of view; keep it elsewhere.
      fitFov: mounted || !this.cameraKnown,
    });
    if (!solved || solved.hfovDeg < 30 || solved.hfovDeg > 120) {
      return this.set({ status: 'Those distances do not match what the camera sees. Check them and try again.' });
    }
    const tenth = (value: number) => Math.round(value * 10) / 10;
    this.save({
      ...settings,
      hfovDeg: tenth(solved.hfovDeg), yawDeg: tenth(solved.yawDeg), pitchDeg: tenth(solved.pitchDeg),
    });
    if (mounted) {
      markMounted(this.deps.storage, screenName);
      this.cameraKnown = true;
    }
    this.resetHead();
    this.set({ status: 'Calibrated. Move your head around.' });
  }

  changeSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
    if (typeof value === 'number' && (!Number.isFinite(value) || (POSITIVE.includes(key) && value <= 0))) return;
    const next = { ...this.state.settings, [key]: value };
    // Angles solved for one camera arrangement are meaningless in the other.
    if (key === 'cameraMode') Object.assign(next, { yawDeg: 0, pitchDeg: 0 });
    this.save(next);
    this.recenter();
  }

  resetSettings() {
    resetScreen(this.deps.storage, this.state.screenName);
    this.loadSettings();
  }

  private set(patch: Partial<SessionState>) {
    const changed = (Object.keys(patch) as (keyof SessionState)[]).some((key) => patch[key] !== this.state[key]);
    if (!changed) return;
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  private save(settings: Settings) {
    saveProfile(this.deps.storage, this.state.screenName, settings);
    this.set({ settings });
  }

  private loadSettings() {
    const screenName = this.deps.screen().name;
    const { settings, cameraKnown } = loadProfile(this.deps.storage, screenName);
    this.cameraKnown = cameraKnown;
    this.recenter();
    this.set({ settings, screenName });
  }

  private resetHead() {
    this.filters = headFilters();
    this.target = this.head = this.rest = null;
    this.recent = [];
    this.seen = false;
    this.velocity = { ...ZERO };
  }

  private cameraPosition(): Vec3 {
    const { settings } = this.state;
    if (settings.cameraMode === 'mounted') {
      const { width, height } = this.deps.screen();
      return { x: 0, y: screenSizeCm(settings.diagonalInches, width / height).height / 2 + 0.8, z: 0 };
    }
    return { x: settings.cameraRight, y: settings.cameraUp, z: settings.cameraForward };
  }

  private read(timeSeconds: number): Move | null {
    const reading = this.tracker?.read();
    if (!reading || !this.video) return null;
    const size = { width: this.video.videoWidth, height: this.video.videoHeight };
    const { eyes, hands } = reading;
    if (this.state.mode === 'hands') {
      // Ignore the face, which may still arrive while the hand tracker is loading.
      if (!hands) return null;
      this.hands = hands;
      return this.moveModel(hands, timeSeconds, size);
    }
    if (eyes === undefined) return null;
    if (!eyes) {
      this.set({
        status: this.seen ? 'No face found.' : this.state.status,
        warning: this.target ? 'The camera can’t see your face. Move back toward the middle.' : '',
      });
      this.seen = false;
      this.recent = [];
      return null;
    }
    const regained = !this.seen;
    if (regained) {
      this.filters = headFilters();
      this.velocity = { ...ZERO };
      this.seenSince = timeSeconds;
    }
    this.seen = true;
    this.set({
      status: regained ? 'Tracking your head.' : this.state.status,
      warning: nearFrameEdge(eyes[0], eyes[1]) ? 'You’re near the edge of the camera’s view.' : '',
    });
    const raw = headInCamera(eyes[0], eyes[1], {
      ...size, hfovDeg: this.state.settings.hfovDeg, ipdCm: this.state.settings.ipdCm,
    });
    this.recent = [...this.recent.slice(-29), raw];
    const next = { ...ZERO };
    for (const axis of AXES) next[axis] = this.filters[axis].filter(raw[axis], timeSeconds);
    const elapsed = timeSeconds - this.readAt;
    if (!regained && this.target && elapsed > 0) {
      for (const axis of AXES) {
        this.velocity[axis] = approach(this.velocity[axis], (next[axis] - this.target[axis]) / elapsed, elapsed, 0.08);
      }
    }
    this.readAt = timeSeconds;
    this.target = next;
    return null;
  }

  private moveModel(hands: Vec3[][], timeSeconds: number, size: { width: number; height: number }) {
    const move = this.manipulator.update(hands, timeSeconds * 1000, size, { keyHeld: this.keyHeld });
    // Only once it has lasted: a hand clipping the edge in passing needs no advice.
    this.clippedSince = this.manipulator.clipped ? this.clippedSince ?? timeSeconds : null;
    const clipped = this.clippedSince !== null && timeSeconds - this.clippedSince >= 0.5;
    this.set({
      held: move.grabbed > 0,
      grab: clipped ? 'A hand is partly out of view: move back or toward the middle'
        : move.grabbed === 2 ? 'Both hands: pull apart, steer, or move together'
        : move.grabbed ? 'Grabbed: drag to turn'
        : CUES[hands.length && this.manipulator.cue === 'none' ? 'show' : this.manipulator.cue],
    });
    return move;
  }

  // The camera delivers about 30 readings a second; easing fills the frames between them.
  private ease(dtSeconds: number, timeSeconds: number) {
    if (!this.target) return;
    if (!this.head) {
      this.head = { ...this.target };
      this.headMid = { ...this.target };
    }
    // Ease in more gently just after finding the face again, to avoid a snap.
    const smoothing = timeSeconds - this.seenSince < 0.3 ? 0.06 : 0.025;
    for (const axis of AXES) {
      if (!this.seen) {
        const glide = coast({ position: this.target[axis], velocity: this.velocity[axis] }, dtSeconds, 0.15);
        this.target[axis] = glide.position;
        this.velocity[axis] = glide.velocity;
      }
      const eased = glide({ mid: this.headMid[axis], value: this.head[axis] }, this.target[axis], dtSeconds, smoothing);
      this.headMid[axis] = eased.mid;
      this.head[axis] = eased.value;
    }
  }

  private offset(timeSeconds: number): Vec3 {
    if (!this.head) return ZERO;
    const { settings } = this.state;
    const eye = cameraToScreen(this.head, {
      position: this.cameraPosition(), yawDeg: settings.yawDeg, pitchDeg: settings.pitchDeg,
    });
    if (!this.rest) {
      if (!this.seen || timeSeconds - this.seenSince < SETTLE_SECONDS) return ZERO;
      this.rest = eye;
      this.restDistance = eye.z > 10 ? eye.z : DEFAULT_DISTANCE;
    }
    return { x: eye.x - this.rest.x, y: eye.y - this.rest.y, z: eye.z - this.rest.z };
  }
}
