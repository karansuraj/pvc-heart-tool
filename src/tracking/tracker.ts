// Camera and face/hand tracking. The library and its models are only downloaded once
// someone turns the feature on. Video is processed in the browser and never uploaded.
import type { FaceLandmarker, HandLandmarker } from '@mediapipe/tasks-vision';
import type { Vec3 } from './geometry.ts';

// Keep the version in step with the one in package.json.
const WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.17/wasm';
const FACE_MODEL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const HAND_MODEL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const IRIS_CENTRES = [468, 473];

export interface Reading {
  /** The two iris centres, null if there is no face, undefined while hands are tracked. */
  eyes: Vec3[] | null | undefined;
  /** One 21-point list per hand, or null while the head is tracked. */
  hands: Vec3[][] | null;
}

export interface Tracker {
  setHands(on: boolean): Promise<void>;
  /** undefined: no new camera frame yet. */
  read(): Reading | undefined;
  stop(): void;
}

let facePromise: Promise<FaceLandmarker> | null = null;
let handsPromise: Promise<HandLandmarker> | null = null;

async function loadFace() {
  const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
  const files = await FilesetResolver.forVisionTasks(WASM);
  return FaceLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: FACE_MODEL, delegate: 'GPU' },
    runningMode: 'VIDEO',
    numFaces: 1,
    minFaceDetectionConfidence: 0.3,
    minFacePresenceConfidence: 0.3,
    minTrackingConfidence: 0.3,
  });
}

async function loadHands() {
  const { HandLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
  const files = await FilesetResolver.forVisionTasks(WASM);
  return HandLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: HAND_MODEL, delegate: 'GPU' },
    runningMode: 'VIDEO',
    numHands: 2,
    // Finding a new hand takes the default 0.5, to pick up less that is not one. Holding on to
    // a hand takes less, so it is not lost when seen at an awkward angle.
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.35,
    minTrackingConfidence: 0.35,
  });
}

// Returns a function that is true once for each new camera picture. A live stream's
// currentTime advances continuously, so it cannot be used to detect new frames.
export function frameGate(video: HTMLVideoElement) {
  if (typeof video.requestVideoFrameCallback === 'function') {
    let fresh = false;
    const onFrame = () => {
      fresh = true;
      video.requestVideoFrameCallback(onFrame);
    };
    video.requestVideoFrameCallback(onFrame);
    return () => {
      const result = fresh;
      fresh = false;
      return result;
    };
  }
  let lastTime = -1;
  return () => {
    if (video.currentTime === lastTime) return false;
    lastTime = video.currentTime;
    return true;
  };
}

// Each start stops only the stream it opened: an earlier start can still be waiting at the
// permission prompt while a later one runs.
function stopCamera(video: HTMLVideoElement, stream: MediaStream) {
  stream.getTracks().forEach((track) => track.stop());
  if (video.srcObject === stream) video.srcObject = null;
}

let latestStart = 0;

export async function startTracker(video: HTMLVideoElement, deviceId?: string): Promise<Tracker> {
  const start = ++latestStart;
  if (!navigator.mediaDevices) throw new Error('this browser does not allow camera use on this page');
  const stream = await navigator.mediaDevices.getUserMedia({
    video: {
      width: { ideal: 1280 },
      height: { ideal: 720 },
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    },
  });
  if (start !== latestStart) {
    stopCamera(video, stream);
    throw new Error('Replaced by a newer start');
  }
  try {
    video.srcObject = stream;
    await video.play();
  } catch (error) {
    stopCamera(video, stream);
    throw error;
  }
  const isNewFrame = frameGate(video);

  // Neither model is downloaded until its mode is first used.
  let face: FaceLandmarker | null = null;
  let hands: HandLandmarker | null = null;
  let handsWanted = false;

  return {
    async setHands(on) {
      handsWanted = on;
      if (on) {
        handsPromise ??= loadHands().catch((error) => {
          handsPromise = null;
          throw error;
        });
        hands = await handsPromise;
      } else {
        facePromise ??= loadFace().catch((error) => {
          facePromise = null;
          throw error;
        });
        face = await facePromise;
      }
    },

    read() {
      // Unplugged, or permission withdrawn: no more frames will ever come.
      if (stream.getTracks().some((track) => track.readyState === 'ended')) {
        throw new Error('the camera disconnected');
      }
      if (video.readyState < 2 || !isNewFrame()) return undefined;
      const now = performance.now();
      try {
        if (handsWanted) return hands ? { eyes: undefined, hands: hands.detectForVideo(video, now).landmarks } : undefined;
        if (!face) return undefined;
        const found = face.detectForVideo(video, now).faceLandmarks[0];
        return { eyes: found ? IRIS_CENTRES.map((i) => found[i]) : null, hands: null };
      } catch (error) {
        // A model that has broken stays broken: load it afresh next time.
        facePromise = null;
        handsPromise = null;
        throw error;
      }
    },

    stop() {
      stopCamera(video, stream);
    },
  };
}
