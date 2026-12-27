import { useRef, useState, useCallback, useEffect } from "react";
import { Canvas } from "@react-three/fiber";
import { Environment } from "@react-three/drei";
import { HeartModel } from "./HeartModel";
import { Hotspot } from "./Hotspot";
import { ViewerControls } from "./ViewerControls";
import { VisualSettingsPanel, DEFAULT_VISUAL_SETTINGS } from "./VisualSettings";
import type { VisualSettingsState } from "./VisualSettings";
import { CameraController } from "./CameraController";
import type { CameraControllerHandle } from "./CameraController";
import { SurfacePointer } from "./SurfacePointer";
import { StaticShadows } from "./StaticShadows";
import { TrackingRig } from "./TrackingRig";
import { TrackingPanel } from "./TrackingPanel";
import { useTracking } from "./useTracking";
import { useMediaQuery } from "./useMediaQuery";
import { noHandMotion } from "../tracking/view.ts";
import { pvcOrigins } from "../data/pvcOrigins";
import { getModelConfig, activeModelId as defaultModelId } from "../data/modelConfigs";

interface HeartViewerProps {
  selectedId: string | null;
  onSelectRegion: (id: string) => void;
  onHoverRegion?: (id: string | null) => void;
  mappingMode?: boolean;
  onMappingClick?: (position: [number, number, number]) => void;
  mappedPositions?: Record<string, [number, number, number] | null>;
  pendingPosition?: [number, number, number] | null;
  modelId?: string;
  /** Narrow screens: toolbar and hand control sit below the heart instead of over it. */
  stacked?: boolean;
  /** Phones on their side: toolbar, heart and hand control in a row, none over another. */
  sideways?: boolean;
}

export function HeartViewer({
  selectedId,
  onSelectRegion,
  mappingMode = false,
  onMappingClick,
  onHoverRegion,
  mappedPositions,
  pendingPosition,
  modelId,
  stacked = false,
  sideways = false,
}: HeartViewerProps) {
  const cameraRef = useRef<CameraControllerHandle>(null);
  const [autoRotate, setAutoRotate] = useState(false);
  const [modelCenter, setModelCenter] = useState<[number, number, number]>([0, 0, 0]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [visualSettings, setVisualSettings] = useState<VisualSettingsState>(DEFAULT_VISUAL_SETTINGS);

  const [focusOnSelect, setFocusOnSelect] = useState(false);
  const [hoverPosition, setHoverPosition] = useState<[number, number, number] | null>(null);

  const currentModelId = modelId ?? defaultModelId;

  // Optional head and hand tracking; does nothing until turned on from the toolbar.
  const { session, state: tracking } = useTracking();
  const [trackingOpen, setTrackingOpen] = useState(false);
  const motionRef = useRef(noHandMotion());

  const [modelLoaded, setModelLoaded] = useState(false);
  const handleCentered = useCallback((center: [number, number, number]) => {
    setModelCenter(center);
    setModelLoaded(true);
  }, []);

  // Fly camera to selected hotspot position
  useEffect(() => {
    if (!selectedId || !focusOnSelect || mappingMode) return;

    const positions = getModelConfig(currentModelId)?.hotspotPositions ?? {};
    const origin = pvcOrigins.find((o) => o.id === selectedId);
    if (!origin) return;

    const pos = positions[origin.id];
    if (!pos) return; // Origin not mapped for this model
    cameraRef.current?.flyTo(pos);
  }, [selectedId, focusOnSelect, mappingMode, currentModelId, mappedPositions]);

  const handleZoomIn = useCallback(() => cameraRef.current?.zoomIn(), []);
  const handleZoomOut = useCallback(() => cameraRef.current?.zoomOut(), []);
  const handleResetView = useCallback(() => {
    // Level any hand roll too.
    motionRef.current = noHandMotion();
    cameraRef.current?.resetView();
  }, []);
  const handleSaveDefaultView = useCallback(() => cameraRef.current?.saveAsDefault(), []);
  const handleToggleAutoRotate = useCallback(() => {
    setAutoRotate((prev) => {
      const next = !prev;
      cameraRef.current?.setAutoRotate(next);
      return next;
    });
  }, []);

  const handleModelClick = useCallback(
    (position: [number, number, number]) => {
      if (mappingMode && onMappingClick) {
        onMappingClick(position);
      }
    },
    [mappingMode, onMappingClick]
  );

  const { brightness, envMapIntensity, exposure } = visualSettings;
  const touch = useMediaQuery("(pointer: coarse)");

  return (
    <div
      style={{
        width: "100%",
        ...(stacked ? { minHeight: 0 } : { height: "100%" }),
        display: "flex",
        flexDirection: sideways ? "row" : "column",
        background: "#0a0a1a",
        position: "relative",
      }}
    >
      {/* The heart and what is drawn over it. Stacked, it gives up height to the hand-control card. */}
      <div
        style={{
          position: "relative",
          ...(stacked
            ? { flex: "0 1000 48dvh", minHeight: "28dvh" }
            : sideways
              ? { flex: "1 1 0", minWidth: "160px" }
              : { flex: 1, minHeight: 0 }),
        }}
      >
        <Canvas
          camera={{ position: [0, 1, 4], fov: 45 }}
          shadows
          gl={{ toneMapping: 3, toneMappingExposure: exposure }}
          style={{ width: "100%", height: "100%" }}
        >
          {/* Lighting */}
          <ambientLight intensity={0.15 * brightness} />
          <directionalLight
            position={[5, 5, 5]}
            intensity={0.35 * brightness}
            castShadow
            shadow-mapSize-width={1024}
            shadow-mapSize-height={1024}
          />
          <directionalLight position={[-3, 3, -3]} intensity={0.15 * brightness} />
          <pointLight position={[0, 2, 0]} intensity={0.1 * brightness} color="#ff8888" />

          {/* Environment for reflections */}
          <Environment preset="studio" environmentIntensity={envMapIntensity * brightness} />

          {/* Heart model */}
          <HeartModel
            modelId={currentModelId}
            onCentered={handleCentered}
            onSurfaceClick={handleModelClick}
            visualSettings={visualSettings}
          />

          {/* PVC origin hotspots — use config positions, fall back to pvcOrigins defaults */}
          {!mappingMode &&
            (() => {
              const positions = getModelConfig(currentModelId)?.hotspotPositions ?? {};
              return pvcOrigins.map((origin) => {
                const pos = positions[origin.id];
                if (!pos) return null; // Skip origins not mapped for this model
                return (
                  <Hotspot
                    key={`${currentModelId}-${origin.id}`}
                    origin={{ ...origin, hotspotPosition: pos }}
                    isSelected={selectedId === origin.id}
                    onClick={onSelectRegion}
                    onHover={onHoverRegion}
                  />
                );
              });
            })()}

          {/* Mapping mode: surface pointer tracker, markers, pending click */}
          {mappingMode && (
            <>
              <SurfacePointer onHoverPosition={setHoverPosition} />

              {/* Assigned mapping markers — use origin's color, always on top */}
              {mappedPositions &&
                Object.entries(mappedPositions).map(([id, pos]) => {
                  if (!pos) return null;
                  const origin = pvcOrigins.find((o) => o.id === id);
                  const color = origin?.hotspotColor ?? "#44cc88";
                  return (
                    <group key={id} position={pos} raycast={() => null}>
                      {/* Outer glow ring */}
                      <mesh raycast={() => null}>
                        <sphereGeometry args={[0.05, 16, 16]} />
                        <meshBasicMaterial
                          color={color}
                          transparent
                          opacity={0.3}
                          depthTest={false}
                        />
                      </mesh>
                      {/* Inner solid dot */}
                      <mesh raycast={() => null}>
                        <sphereGeometry args={[0.025, 12, 12]} />
                        <meshBasicMaterial
                          color={color}
                          depthTest={false}
                        />
                      </mesh>
                    </group>
                  );
                })}

              {/* Pending click marker (orange) — large, always on top */}
              {pendingPosition && (
                <group position={pendingPosition} raycast={() => null}>
                  {/* Outer pulse ring */}
                  <mesh raycast={() => null}>
                    <ringGeometry args={[0.06, 0.09, 32]} />
                    <meshBasicMaterial
                      color="#ffaa22"
                      transparent
                      opacity={0.6}
                      depthTest={false}
                      side={2}
                    />
                  </mesh>
                  {/* Inner solid dot */}
                  <mesh raycast={() => null}>
                    <sphereGeometry args={[0.04, 16, 16]} />
                    <meshBasicMaterial
                      color="#ffaa22"
                      depthTest={false}
                    />
                  </mesh>
                </group>
              )}
            </>
          )}

          {/* Shadows, drawn only when they change */}
          <StaticShadows loaded={modelLoaded} settings={visualSettings} />

          {/* Camera controls */}
          <CameraController ref={cameraRef} autoRotate={autoRotate} orbitTarget={modelCenter} />
          <TrackingRig session={session} cameraRef={cameraRef} motionRef={motionRef} />
        </Canvas>

        {/* Settings panel */}
        {settingsOpen && (
          <VisualSettingsPanel
            sideways={sideways}
            settings={visualSettings}
            onChange={setVisualSettings}
            onClose={() => setSettingsOpen(false)}
          />
        )}

        {/* Model selector disabled — single model (Interior Heart High Detail) per EP physician guidance */}

        {/* Mode indicator */}
        {mappingMode && (
          <div
            style={{
              position: "absolute",
              top: "12px",
              left: "50%",
              transform: "translateX(-50%)",
              background: "rgba(68, 136, 255, 0.9)",
              color: "#fff",
              padding: "6px 16px",
              borderRadius: "6px",
              fontSize: "12px",
              fontWeight: 600,
              pointerEvents: "none",
              zIndex: 10,
            }}
          >
            MAPPING MODE — Click on heart to place marker
          </div>
        )}

        {/* Coordinate readout — bottom left, mapping mode only */}
        {mappingMode && hoverPosition && (
          <div
            style={{
              position: "absolute",
              bottom: "28px",
              left: "12px",
              fontSize: "11px",
              fontFamily: "monospace",
              color: "rgba(255,255,255,0.5)",
              pointerEvents: "none",
              zIndex: 10,
            }}
          >
            [{hoverPosition.map((n) => n.toFixed(3)).join(", ")}]
          </div>
        )}

        {/* Keyboard hint */}
        <div
          style={{
            position: "absolute",
            bottom: "8px",
            left: "50%",
            transform: "translateX(-50%)",
            fontSize: "10px",
            color: "rgba(255,255,255,0.35)",
            pointerEvents: "none",
            ...(sideways ? { width: "100%", textAlign: "center" } : { whiteSpace: "nowrap" }),
          }}
        >
          {touch
            ? "Drag to rotate · Pinch to zoom · Two fingers to pan"
            : stacked
              ? "Drag to rotate · Scroll to zoom · Right-click to pan"
              : "Drag to rotate · Scroll to zoom · Right-click to pan · Middle-click to pan"}
        </div>
      </div>

      {/* Toolbar: over the heart, a row under it when stacked, or a column beside it on a phone on its side */}
      <ViewerControls
        horizontal={stacked}
        sideways={sideways}
        onZoomIn={handleZoomIn}
        onZoomOut={handleZoomOut}
        onResetView={handleResetView}
        onToggleAutoRotate={handleToggleAutoRotate}
        autoRotate={autoRotate}
        onToggleSettings={() => setSettingsOpen((p) => !p)}
        settingsOpen={settingsOpen}
        focusOnSelect={focusOnSelect}
        onToggleFocusOnSelect={() => setFocusOnSelect((p) => !p)}
        onSaveDefaultView={handleSaveDefaultView}
        onToggleTracking={() => setTrackingOpen((p) => !p)}
        cameraOn={tracking.running}
        cameraShown={trackingOpen}
      />

      {/* Head and hand tracking panel */}
      <TrackingPanel
        stacked={stacked}
        sideways={sideways}
        session={session}
        state={tracking}
        open={trackingOpen}
        onOpen={() => setTrackingOpen(true)}
        onClose={() => setTrackingOpen(false)}
      />
    </div>
  );
}
