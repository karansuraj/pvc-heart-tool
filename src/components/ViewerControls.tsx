import { useCallback } from "react";

interface ViewerControlsProps {
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetView: () => void;
  onToggleAutoRotate: () => void;
  autoRotate: boolean;
  onToggleSettings: () => void;
  settingsOpen: boolean;
  focusOnSelect: boolean;
  onToggleFocusOnSelect: () => void;
  onSaveDefaultView: () => void;
  onToggleTracking: () => void;
  cameraOn: boolean;
  cameraShown: boolean;
  /** A row under the heart, instead of a column over its left side. */
  horizontal?: boolean;
  /** Two columns beside the heart, for screens too short for one. */
  sideways?: boolean;
}

const btnStyle: React.CSSProperties = {
  width: "36px",
  height: "36px",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  background: "rgba(255,255,255,0.12)",
  backdropFilter: "blur(12px)",
  border: "1px solid rgba(255,255,255,0.15)",
  borderRadius: "8px",
  color: "#fff",
  fontSize: "18px",
  cursor: "pointer",
  transition: "all 0.15s ease",
  lineHeight: 1,
  padding: 0,
  userSelect: "none",
};

const btnHoverStyle: React.CSSProperties = {
  background: "rgba(255,255,255,0.25)",
};

function ToolbarButton({
  title,
  onClick,
  children,
  active,
  dot,
}: {
  title: string;
  onClick: () => void;
  children: React.ReactNode;
  active?: boolean;
  /** A green dot on the icon: something this button controls is running. */
  dot?: boolean;
}) {
  const handleMouseEnter = useCallback((e: React.MouseEvent<HTMLButtonElement>) => {
    Object.assign(e.currentTarget.style, btnHoverStyle);
  }, []);
  const handleMouseLeave = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.currentTarget.style.background = active
        ? "rgba(255,255,255,0.25)"
        : "rgba(255,255,255,0.12)";
    },
    [active]
  );

  return (
    <button
      data-tip={title}
      aria-label={title}
      onClick={onClick}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      style={{
        ...btnStyle,
        position: "relative",
        ...(active ? { background: "rgba(255,255,255,0.25)", borderColor: "rgba(255,255,255,0.3)" } : {}),
      }}
    >
      {children}
      {dot && (
        <span
          style={{
            position: "absolute",
            top: "3px",
            right: "3px",
            width: "8px",
            height: "8px",
            borderRadius: "50%",
            background: "#4ade80",
          }}
        />
      )}
    </button>
  );
}

export function ViewerControls({
  onZoomIn,
  onZoomOut,
  onResetView,
  onToggleAutoRotate,
  autoRotate,
  onToggleSettings,
  settingsOpen,
  focusOnSelect,
  onToggleFocusOnSelect,
  onSaveDefaultView,
  onToggleTracking,
  cameraOn,
  cameraShown,
  horizontal = false,
  sideways = false,
}: ViewerControlsProps) {
  // A phone has no room to spare for dividers.
  const divider = horizontal || sideways ? null : (
    <div style={{ width: "24px", height: "1px", background: "rgba(255,255,255,0.15)", margin: "2px auto" }} />
  );

  return (
    <div
      style={{
        ...(horizontal
          ? { display: "flex", flexShrink: 0, justifyContent: "center", padding: "6px 4px", gap: "4px" }
          : sideways
            ? {
                display: "grid",
                gridTemplateColumns: "repeat(2, 36px)",
                order: -1, // first in the row, though after the heart in the page
                alignContent: "center",
                flexShrink: 0,
                padding: "4px",
                gap: "4px",
              }
            : {
                display: "flex",
                position: "absolute",
                left: "12px",
                top: "50%",
                transform: "translateY(-50%)",
                flexDirection: "column",
                gap: "6px",
              }),
        zIndex: 10,
      }}
    >
      {/* Zoom in */}
      <ToolbarButton title="Zoom in" onClick={onZoomIn}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <circle cx="11" cy="11" r="7" />
          <line x1="21" y1="21" x2="16.65" y2="16.65" />
          <line x1="11" y1="8" x2="11" y2="14" />
          <line x1="8" y1="11" x2="14" y2="11" />
        </svg>
      </ToolbarButton>

      {/* Zoom out */}
      <ToolbarButton title="Zoom out" onClick={onZoomOut}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <circle cx="11" cy="11" r="7" />
          <line x1="21" y1="21" x2="16.65" y2="16.65" />
          <line x1="8" y1="11" x2="14" y2="11" />
        </svg>
      </ToolbarButton>

      {divider}

      {/* Reset view */}
      <ToolbarButton title="Reset view" onClick={onResetView}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
          <path d="M3 3v5h5" />
        </svg>
      </ToolbarButton>

      {/* Save current view as default */}
      <ToolbarButton title="Save current view as default" onClick={onSaveDefaultView}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
          <polyline points="17 21 17 13 7 13 7 21" />
          <polyline points="7 3 7 8 15 8" />
        </svg>
      </ToolbarButton>

      {/* Toggle auto-rotate */}
      <ToolbarButton title={autoRotate ? "Stop rotation" : "Auto-rotate"} onClick={onToggleAutoRotate} active={autoRotate}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21.5 2v6h-6" />
          <path d="M2.5 22v-6h6" />
          <path d="M2.5 11.5a10 10 0 0 1 18.8-4.3L21.5 8" />
          <path d="M21.5 12.5a10 10 0 0 1-18.8 4.2L2.5 16" />
        </svg>
      </ToolbarButton>

      {/* Focus on select toggle */}
      <ToolbarButton title={focusOnSelect ? "Auto-focus on select: ON" : "Auto-focus on select: OFF"} onClick={onToggleFocusOnSelect} active={focusOnSelect}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="3" />
          <path d="M2 12h3" />
          <path d="M19 12h3" />
          <path d="M12 2v3" />
          <path d="M12 19v3" />
        </svg>
      </ToolbarButton>

      {divider}

      {/* Hand control, with head tracking as an extra */}
      <ToolbarButton
        title={
          cameraOn
            ? `Camera is on. ${cameraShown ? "Hide" : "Show"} the video`
            : cameraShown
              ? "Close camera setup"
              : "Hand control, beta (uses your camera)"
        }
        onClick={onToggleTracking}
        active={cameraOn || cameraShown}
        dot={cameraOn}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
          <circle cx="12" cy="13" r="4" />
        </svg>
      </ToolbarButton>

      {/* Settings */}
      <ToolbarButton title="Display settings" onClick={onToggleSettings} active={settingsOpen}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      </ToolbarButton>
    </div>
  );
}
