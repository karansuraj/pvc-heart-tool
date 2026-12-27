import { Fragment, useEffect, useRef, useState } from "react";
import type { Mode, SessionState, TrackingSession } from "../tracking/session.ts";
import type { Settings } from "../tracking/settings.ts";

interface Props {
  session: TrackingSession;
  state: SessionState;
  /** Showing the video, gesture list and options. While the camera is on, the current direction stays up regardless. */
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  /** Narrow screens: a block under the heart, so nothing covers it. */
  stacked?: boolean;
  /** Phones on their side: a column beside the heart. */
  sideways?: boolean;
}

const button: React.CSSProperties = {
  flex: 1,
  padding: "6px 8px",
  background: "rgba(68,136,255,0.25)",
  border: "1px solid rgba(68,136,255,0.6)",
  borderRadius: "6px",
  color: "#fff",
  fontSize: "12px",
  cursor: "pointer",
};
const chosen: React.CSSProperties = { ...button, background: "#4488ff" };
const field: React.CSSProperties = {
  width: "80px",
  padding: "2px 4px",
  background: "#0a0a1a",
  border: "1px solid rgba(255,255,255,0.15)",
  borderRadius: "4px",
  color: "#fff",
  fontSize: "12px",
};
const row: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  gap: "8px",
  margin: "4px 0",
};
const small: React.CSSProperties = { ...button, flex: "none", padding: "4px 10px" };
/** Out of sight but still drawn: a video that is not drawn can stop handing over camera frames. */
const unseen: React.CSSProperties = {
  position: "absolute",
  width: "1px",
  height: "1px",
  overflow: "hidden",
  opacity: 0,
  pointerEvents: "none",
};
const note: React.CSSProperties = { color: "#999", margin: "6px 0", lineHeight: 1.45 };
const badge: React.CSSProperties = {
  position: "absolute",
  left: "50%",
  transform: "translateX(-50%)",
  padding: "6px 12px",
  borderRadius: "6px",
  fontSize: "12px",
  whiteSpace: "nowrap",
  pointerEvents: "none",
  zIndex: 15,
};

/** A number box that lets you type freely and passes on each complete number. */
function NumberField({
  label,
  value,
  step,
  onChange,
}: {
  label: string;
  value: number;
  step: number;
  onChange: (value: number) => void;
}) {
  const [text, setText] = useState(String(value));
  const [shown, setShown] = useState(value);
  // Follow changes made elsewhere (calibration, another screen) without fighting typing.
  if (value !== shown) {
    setShown(value);
    if (parseFloat(text) !== value) setText(String(value));
  }
  return (
    <label style={row}>
      {label}
      <input
        type="number"
        step={step}
        value={text}
        style={field}
        onChange={(e) => {
          setText(e.target.value);
          if (Number.isFinite(e.target.valueAsNumber)) onChange(e.target.valueAsNumber);
        }}
      />
    </label>
  );
}

/** Green while the hands have hold, blue otherwise. */
function Dot({ held }: { held: boolean }) {
  return (
    <span
      style={{ width: "8px", height: "8px", flexShrink: 0, borderRadius: "50%", background: held ? "#4ade80" : "#4488ff" }}
    />
  );
}

const GESTURES = [
  ["Turn", "pinch and drag"],
  ["Zoom", "two pinches, pull apart"],
  ["Roll", "two pinches, steer"],
  ["Shift", "two pinches, move together"],
];

/** What to do next, following what the tracker sees you doing. */
function Direction({ state }: { state: SessionState }) {
  return (
    <div role="status" style={{ display: "flex", alignItems: "center", gap: "6px", margin: "8px 0", minHeight: "32px" }}>
      <Dot held={state.held} />
      <span style={{ fontWeight: 600 }}>
        {state.mode === "hands" ? state.grab || "Hand control on" : state.status || "Head tracking on"}
      </span>
    </div>
  );
}

/** Every gesture at a glance, for someone still learning them. */
function GestureList() {
  return (
    <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "2px 10px", margin: "0 0 8px" }}>
      {GESTURES.map(([action, gesture]) => (
        <Fragment key={action}>
          <dt style={{ color: "#fff" }}>{action}</dt>
          <dd style={{ margin: 0, color: "#aaa" }}>{gesture}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

/** Draws the hands the tracker sees over the camera preview, green while they have hold. */
function HandDots({ session }: { session: TrackingSession }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let drawn: unknown;
    let frame = 0;
    const draw = () => {
      frame = requestAnimationFrame(draw);
      const canvas = ref.current;
      const context = canvas?.getContext("2d");
      if (!canvas || !context || drawn === session.hands) return;
      drawn = session.hands;
      const { width, height } = canvas;
      context.clearRect(0, 0, width, height);
      context.fillStyle = context.strokeStyle = session.getState().held ? "#4ade80" : "#ffffff";
      context.lineWidth = 2;
      for (const hand of session.hands) {
        hand.forEach((point, i) => {
          context.beginPath();
          context.arc(point.x * width, point.y * height, i === 4 || i === 8 ? 6 : 3, 0, 2 * Math.PI);
          context.fill();
        });
        // The pinch: thumb tip to index tip.
        context.beginPath();
        context.moveTo(hand[4].x * width, hand[4].y * height);
        context.lineTo(hand[8].x * width, hand[8].y * height);
        context.stroke();
      }
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [session]);
  return (
    <canvas ref={ref} width={320} height={180} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
  );
}

export function TrackingPanel({ session, state, open, onOpen, onClose, stacked = false, sideways = false }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const countdownTimer = useRef<number | undefined>(undefined);
  const [countdown, setCountdown] = useState(0);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [cameraId, setCameraId] = useState("");
  const { running, starting, mode, settings, screenName } = state;
  const [options, setOptions] = useState(false);
  const videoHidden = running && !open;
  const modeName = mode === "head" ? "Head tracking" : "Hand control";
  const visible = open || running || starting || state.status !== "";

  const cancelCountdown = () => {
    window.clearInterval(countdownTimer.current);
    setCountdown(0);
  };

  const turnOff = () => {
    cancelCountdown();
    session.stop();
    onClose();
  };

  const start = (deviceId?: string) => {
    if (videoRef.current) void session.start(videoRef.current, deviceId);
  };
  const chooseMode = (next: Mode) => {
    cancelCountdown();
    void session.setMode(next);
  };

  // Camera names are only available once permission has been given.
  useEffect(() => {
    if (!running) return;
    void navigator.mediaDevices
      .enumerateDevices()
      .then((devices) => {
        setCameras(devices.filter((d) => d.kind === "videoinput"));
        const stream = videoRef.current?.srcObject as MediaStream | null;
        setCameraId(stream?.getVideoTracks()[0]?.getSettings().deviceId ?? "");
      });
  }, [running]);

  useEffect(() => () => window.clearInterval(countdownTimer.current), []);

  // Space grips without a pinch; G switches between head and hands.
  useEffect(() => {
    if (!running) return;
    const typing = (e: KeyboardEvent) =>
      e.target instanceof HTMLElement && e.target.closest("input, select, textarea") !== null;
    const down = (e: KeyboardEvent) => {
      if (typing(e) || e.metaKey || e.ctrlKey) return;
      const current = session.getState().mode;
      if (e.code === "Space" && current === "hands") {
        e.preventDefault(); // or a focused button would be pressed too
        session.keyHeld = true;
      } else if (e.key.toLowerCase() === "g" && !e.repeat) {
        void session.setMode(current === "hands" ? "head" : "hands");
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space") session.keyHeld = false;
    };
    const blur = () => {
      session.keyHeld = false;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, [running, session]);

  const calibrate = () => {
    let remaining = 3;
    setCountdown(remaining);
    countdownTimer.current = window.setInterval(() => {
      remaining -= 1;
      setCountdown(remaining);
      if (remaining > 0) return;
      window.clearInterval(countdownTimer.current);
      session.calibrate();
    }, 1000);
  };

  const number = (key: keyof Settings, label: string, step = 1) => (
    <NumberField
      key={`${screenName}-${key}`}
      label={label}
      step={step}
      value={settings[key] as number}
      onChange={(value) => session.changeSetting(key, value)}
    />
  );

  return (
    <>
      {state.warning && (
        <div
          role="status"
          style={{
            ...badge,
            top: "12px",
            background: "rgba(90,62,8,0.92)",
            color: "#ffe3a3",
            ...(stacked || sideways ? { whiteSpace: "normal", width: "max-content", maxWidth: "calc(100% - 16px)" } : {}),
          }}
        >
          {state.warning}
        </div>
      )}
      {/* Hidden rather than removed when not in use, so the video element is always there to start */}
      <div
        style={{
          // On a phone it takes its own space, under or beside the heart, and scrolls when there isn't enough.
          ...(stacked
            ? { position: "relative", flex: "0 1 auto", minHeight: 0, maxHeight: "40dvh", width: "100%" }
            : sideways
              ? { position: "relative", flex: "0 1 270px", minWidth: 0 }
              : {
                position: "absolute",
                left: "60px",
                bottom: "48px",
                width: "265px",
                maxHeight: "calc(100% - 72px)",
                borderRadius: "10px",
              }),
          overflowY: "auto",
          display: visible ? "block" : "none",
          background: "rgba(20, 20, 35, 0.95)",
          border: `1px solid ${state.held ? "#4ade80" : "rgba(255,255,255,0.12)"}`,
          padding: "10px",
          zIndex: 60,
          color: "#fff",
          fontSize: "12px",
        }}
      >
        <div style={{ ...row, marginTop: 0, ...(sideways ? { flexWrap: "wrap" } : {}) }}>
          <span style={{ fontWeight: 600, fontSize: "13px", whiteSpace: "nowrap" }}>
            {running ? `${modeName} on` : "Hand control"}
            <span
              data-tip="Still being tested. Works best with only you in view."
              style={{
                marginLeft: "6px",
                padding: "1px 5px",
                borderRadius: "4px",
                border: "1px solid #ffd98a",
                color: "#ffd98a",
                fontSize: "10px",
                fontWeight: 600,
              }}
            >
              Beta
            </span>
          </span>
          {!running ? (
            <button style={small} onClick={turnOff} data-tip="Close without starting the camera">
              Close
            </button>
          ) : videoHidden ? (
            <button style={small} onClick={onOpen} data-tip="Show the video, gestures and options">
              Show video ▴
            </button>
          ) : (
            <button style={small} onClick={onClose} data-tip="Hide the video. The camera stays on.">
              Hide video ▾
            </button>
          )}
        </div>

        {!running && (
          <>
            <p style={note}>
              Turn and zoom the heart with your hands. Uses your camera; video stays in your browser and is never
              uploaded. The first start downloads the tracking model.
            </p>
            <p style={{ ...note, color: "#ffd98a" }}>
              Beta: keep other people out of view, or their hands may be picked up as yours.
            </p>
            <div style={row}>
              <button style={button} disabled={starting} onClick={() => start()} data-tip="Your browser may ask for permission">
                {starting ? "Starting…" : "Start camera"}
              </button>
            </div>
          </>
        )}

        <div
          style={
            videoHidden
              ? unseen
              : {
                  display: running || starting ? "block" : "none",
                  position: "relative",
                  // As wide as the picture, so the hand dots stay on it when its height is capped.
                  width: "fit-content",
                  margin: "0 auto",
                  borderRadius: "6px",
                  overflow: "hidden",
                  transform: "scaleX(-1)",
                }
          }
        >
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            style={{ display: "block", maxWidth: "100%", maxHeight: stacked ? "11dvh" : sideways ? "22dvh" : "30vh" }}
          />
          {running && !videoHidden && <HandDots session={session} />}
        </div>

        {running && <Direction state={state} />}
        {running && !videoHidden && mode === "hands" && <GestureList />}
        {!running && state.status && <p style={{ ...note, color: "#ffd98a" }}>{state.status}</p>}

        {running && (
          <div style={row}>
            {!videoHidden && (
              <button
                style={button}
                onClick={() => setOptions(!options)}
                aria-expanded={options}
                data-tip="More tips, head tracking, cameras"
              >
                {options ? "Less ▴" : "Help & options ▾"}
              </button>
            )}
            <button style={button} onClick={turnOff} data-tip="Stop tracking and turn the camera off">
              Turn camera off
            </button>
          </div>
        )}

        {running && !videoHidden && options && (
          <>
            <div style={row}>
              <button
                style={mode === "hands" ? chosen : button}
                onClick={() => chooseMode("hands")}
                data-tip="Turn and zoom with your hands (G)"
              >
                Hands
              </button>
              <button
                style={mode === "head" ? chosen : button}
                onClick={() => chooseMode("head")}
                data-tip="An extra: look around by moving your head (G)"
              >
                Head (extra)
              </button>
            </div>
            {mode === "hands" ? (
              <p style={note}>
                Start from an open hand, then pinch and hold. With two hands, let go with one to carry on turning, or
                change from shifting to zooming or rolling without letting go. Holding <b>Space</b> grips without a pinch. One hand
                never rolls the heart. Reset view levels and re-centres it.
              </p>
            ) : (
              <>
                <p style={note}>Sit how you will watch, then recentre.</p>
                <div style={row}>
                  <button style={button} onClick={() => session.recenter()} data-tip="Make where you sit now the middle">
                    Recentre view
                  </button>
                </div>
              </>
            )}
            {cameras.length > 1 && (
              <select
                style={{ ...field, width: "100%", marginTop: "4px" }}
                value={cameraId}
                onChange={(e) => start(e.target.value)}
              >
                {cameras.map((camera, i) => (
                  <option key={camera.deviceId} value={camera.deviceId}>
                    {camera.label || `Camera ${i + 1}`}
                  </option>
                ))}
              </select>
            )}
          </>
        )}

        {/* Only head tracking depends on where the camera and your eyes are. */}
        {running && !videoHidden && options && mode === "head" && (
          <details style={{ marginTop: "10px" }}>
            <summary style={{ cursor: "pointer", color: "#8fb4ff" }}>Calibrate for this screen</summary>
            <p style={note}>Needed if the camera is off to the side or on another screen. Screen: {screenName}.</p>
            {number("diagonalInches", "Diagonal (inches)", 0.1)}
            <select
              style={{ ...field, width: "100%", margin: "4px 0" }}
              value={settings.cameraMode}
              onChange={(e) => session.changeSetting("cameraMode", e.target.value as Settings["cameraMode"])}
            >
              <option value="mounted">Camera is built into or on this screen</option>
              <option value="separate">Camera is somewhere else</option>
            </select>
            {settings.cameraMode === "separate" && (
              <>
                <p style={note}>From the centre of this screen to the camera, in cm.</p>
                {number("cameraRight", "Right (+) / left (−)")}
                {number("cameraUp", "Above (+) / below (−)")}
                {number("cameraForward", "In front (+) / behind (−)")}
              </>
            )}
            <p style={note}>Sit centred on this screen, measure where your eyes are, press Calibrate and hold still.</p>
            {number("eyeDistance", "Screen to eyes (cm)")}
            {number("eyeHeight", "Eyes above centre (cm)")}
            <div style={row}>
              <button style={button} disabled={countdown > 0} onClick={calibrate} data-tip="Counts down from 3 first">
                {countdown > 0 ? `Hold still: ${countdown}` : "Calibrate"}
              </button>
            </div>
            <p style={note}>Fine-tune</p>
            {number("yawDeg", "Camera turn (°)")}
            {number("pitchDeg", "Camera tilt (°)")}
            {number("hfovDeg", "Camera width of view (°)")}
            {number("ipdCm", "Eye spacing (cm)", 0.1)}
            <div style={row}>
              <button style={button} onClick={() => session.resetSettings()} data-tip="Reset this screen's distances and angles">
                Reset this screen
              </button>
            </div>
          </details>
        )}

      </div>
    </>
  );
}
