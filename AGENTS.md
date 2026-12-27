# AGENTS.md — PVC Heart Localization Tool

Instructions for any AI coding agent (Claude Code, ChatGPT/Codex, Cursor, Copilot, etc.) working in this repo. This is the single source of truth for agent context; `CLAUDE.md` just imports it.

## Keep this file current

Before ending a session, update this file and `PVC-Heart-Visualization-Project-Plan.md` if you changed architecture, data structures, features, or commands, or if you completed or discovered a task. Future agents rely on this being accurate. Update `REFERENCES.md` too if you touched any citation (see below).

## What this project is

An interactive educational web tool for electrophysiology (EP). Users explore a 3D heart, click a PVC (premature ventricular contraction) origin, and see its 12-lead ECG morphology, clinical description, and ablation approach. Audience: medical students, residents, cardiology/EP fellows. Free to use.

**Clinical accuracy is the top constraint.** All clinical content is AI-drafted from published EP literature with citations, and every entry is `reviewStatus: "draft"` until an EP physician validates it. Never invent, "improve", or silently change clinical facts, ECG morphology, or citations. If you must change clinical content, cite a published source, update `REFERENCES.md`, and flag it in your summary for physician review. Never mark an entry `reviewed` yourself.

- Live: https://pvc-heart-tool.vercel.app
- Repo: https://github.com/karansuraj/pvc-heart-tool (private)

## Commands

```bash
npm install
npm run dev       # Vite dev server, http://localhost:5173
npm run build     # tsc -b && vite build -> dist/   (same command Vercel runs)
npm run lint      # eslint .
npm test          # unit tests (node --test, Node 22.18+)
npm run preview   # serve dist/
```

Only the camera tracking and tooltip placement have tests (`test/`). For everything else, verification = `npm run build` passing (strict TypeScript) plus checking the change in the running app.

**Lint baseline is not clean** (4 errors, 6 warnings as of 2026-12-01: `react-hooks/set-state-in-effect`, `react-refresh/only-export-components`, `exhaustive-deps`). Don't add new lint problems, and don't treat the existing ones as caused by your change. Fix them only if asked.

## Definition of done

1. `npm run build` exits 0. Vercel runs this exact command, so a local failure is a deploy failure. TypeScript strict mode makes unused variables/imports errors (`TS6133`), so when you remove UI also remove its props, callbacks, and imports.
2. No new `eslint` errors in files you touched.
3. UI changes checked in a browser (`npm run dev`), not just type-checked.
4. Docs updated per the section above.

Commit, push, and deploy only when the user asks. Deploy is `vercel --prod --yes` after a passing build; never deploy a failing or unverified build.

## Tech stack

React 19, TypeScript (~6.0, strict), Vite 8, React Three Fiber 9 + `@react-three/drei` + three 0.187, `three-mesh-bvh` for raycasting, deployed on Vercel (static + CDN). Inline styles only; no CSS framework.

**Do not upgrade `typescript` to 7.0.x.** It has no JS compiler API, `typescript-eslint` can't support it, and `npm install` fails with ERESOLVE on Vercel (see PR #47; Dependabot ignores 7.0.x in `.github/dependabot.yml`). 7.1+ is not blocked.

## Architecture

```
src/App.tsx                    Root state: selectedId, detailId, hoveredId, mappingMode, model
├── components/HeartViewer.tsx     R3F Canvas, lighting, camera, hotspots, visual settings
│   ├── HeartModel.tsx             GLB load, auto-center/scale, BVH, material/visual settings
│   ├── Hotspot.tsx                Clickable origin markers, hover/selected state, labels
│   ├── CameraController.tsx       OrbitControls, smooth zoom, spin-to-hotspot, save/load view
│   ├── SurfacePointer.tsx         Raycasts mouse onto heart surface (mapping mode)
│   ├── ViewerControls.tsx         Toolbar: zoom, reset, rotate, focus, save view, settings
│   └── VisualSettings.tsx         Brightness, roughness, metalness, opacity, wireframe, tint
├── components/MappingPanel.tsx    Interactive hotspot placement tool ("Edit Mappings")
├── components/RegionList.tsx      Origin list: select / hover / open detail
├── components/ECGPanel.tsx        Schematic 12-lead ECG renderer + expandable modal
├── components/ClinicalInfoPanel.tsx  Description, ECG features, ablation, references
├── components/ResizablePanel.tsx  Collapsible side-by-side split; one above the other when stacked
├── components/useMediaQuery.ts    Media query hook and the STACKED breakpoint
└── components/Tooltips.tsx        One instant tooltip for every `data-tip` (position: placeTip.ts)
```

**Narrow screens** (`STACKED`: 600 px wide or less, or portrait up to 1024 px): the heart is on top, then the toolbar as a row, then the hand-control card, then the list or details. Nothing is laid over the heart except things the user opens (display settings, ECG modal) and head-tracking warnings. The heart gives up height to the card down to `28dvh`, after which the card scrolls. Both layouts keep the same element tree, so turning a tablet never remounts the canvas or the camera video. Wider screens, landscape phones included, use the side-by-side layout.

R3F conventions: `useFrame` for animation, `useGLTF` for models, `forwardRef` + `useImperativeHandle` for imperative camera control. Components are functional with hooks.

## Hand control and head tracking (optional, off by default)

Turned on from the camera button in the viewer toolbar. Video is processed in the browser and never uploaded. MediaPipe (`@mediapipe/tasks-vision`, pinned) loads only when the camera is started, with WASM from jsDelivr and models from Google storage; each mode's model downloads the first time that mode is used.

- **Hands are the default.** Pinch to turn, two pinches to zoom and roll, Space grips without a pinch, G switches modes. Head tracking is an extra the user can choose (the choice lasts until the page reloads), not a headline feature.
- **Only deliberate gestures count** (`gestures.ts`; the rules answer real complaints, so keep all four):
  - *Show first.* A hand new to view, or idle for 5 s, must hold itself open for 0.3 s before its pinch counts. A hand in use re-grips after a glance of open.
  - *A fist is not a pinch.* The index tip must be out from the wrist (`POINTING`/`CURLED`); curling freezes the turn at once and lets go. The thumb-index gap alone let fists and relaxed hands grab. Space grips regardless.
  - *A grip stays with one hand,* matched by position and size. Anything else starts afresh and has to show itself. Don't go back to nearest-wrist matching: that passed grips to other detections and let a stale one take the user's own.
  - *Ignore what is not yours:* a detection on top of a bigger one, or (for 5 s after the hand was in use) far smaller than the hand in use.
  - The direction line says which of these is the next step (`Manipulator.cue`).
- **Camera readings can be far apart** on a busy or hot computer. Anything counted in time or per reading must still work at a few readings a second (there are slow-rate tests in `gestures.test.ts`); a limit that only holds at 30 a second once stopped any hand from grabbing.
- **Head mode:** the view turns by the angle the head moves from its rest position. Only this mode uses the screen calibration, so it is only offered there.
- **While the camera is on** a card at the lower left of the viewer (under the heart on narrow screens) always shows the current direction ("Open your hand, then pinch to grab") and Turn camera off. The video (mirrored preview, dots on the tracked hands, green while gripping), gesture list and options can be hidden; don't put the gesture list back into the hidden state. The toolbar camera icon also carries a green dot. Keep all of this: it is how people know they are being tracked and what to do. A hidden `<video>` is shrunk and made transparent, never `display: none`, which can stop camera frames arriving.
- Hands move the camera, not the heart: one hand orbits like a mouse drag (so it can never lean the heart in the screen plane), two hands roll the picture about the line of sight. Two hands moved together shift the picture (`shiftView`, a projection offset), so the heart still turns about its own centre. One grip can change between shifting and zooming/rolling: `shiftShare` in `gestures.ts` blends them from the last 200 ms of movement (tuned on synthetic hands only; no two-handed recording exists). Mouse right-drag pan is unchanged and does move the pivot.
- Camera readings arrive 30 times a second and are eased in two stages (`glide`); a single `approach` makes on-screen speed visibly pulse.
- Tracking runs on the main thread. A worker version was tried (December 2026) and not kept: drawing hitched less, but hand updates fell by about a third and lag grew.
- `src/tracking/` holds the logic (`session.ts`, `gestures.ts`, `geometry.ts`, `view.ts`, `tracker.ts`, `settings.ts`); the UI is `TrackingPanel.tsx`, and `TrackingRig.tsx` applies it each frame.

**When editing the viewer:**
- Mouse controls drive a separate camera inside `CameraController`; `TrackingRig` copies it to the displayed camera. Move the view through `CameraController`'s handle, not `useThree().camera`.
- Shadows are drawn once, by `StaticShadows.tsx`, not every frame (the model is ~700K triangles and redrawing them made tracking stall). If something that casts a shadow starts moving, make it redraw.
- `useFrame` order: OrbitControls (-1), CameraController (-0.5), TrackingRig (-0.25), everything else (0).

**Close to the camera:** distance itself is not the problem (in recordings, a close hand fully in view read steadier than one at arm's length); hands leaving the picture is. Clipped hands are followed more gently and, after 0.5 s, the direction line asks the user to move back.

**Known limitation (labelled Beta in the UI):** hands are told apart only by where they are and how big they look. Someone sitting about as near the camera as the user can still take part, by showing an open hand and pinching, and the tracker reports only two hands (`numHands: 2`). A hand lowered with the pinch still closed and the index out moves the heart until it leaves the picture. There is no check for whether the user is facing the screen: that needs the face model running too, on a main thread already short of time.

**State:** checked with a simulated camera and hands, and against two 30 s recordings (pinching near and far, fist dragging, a still open hand). No recording has a hand being lowered, a second person or two-handed gestures, and the new-hand detection confidence (0.5) has not been tried on a camera. Gesture thresholds come from one person's hand seen from a laptop beside the screen. Not yet ready for site learners (no onboarding, not tested across people or cameras).

## Rotation

Vertical rotation stops at straight above and straight below (OrbitControls' poles). This is deliberate: every side is already reachable, and going over the top would only show the heart upside down, which confuses orientation for learners. Don't remove the stop. Hands stop 15° short of it, because looking straight along the axis turns a sideways drag into spinning.

## Data layer (single source of truth for content: `src/data/`)

| File | Purpose |
|------|---------|
| `pvcOrigins.ts` | 23 origins: clinical text, ECG features, ablation, `references[]`, `reviewStatus` |
| `ecgProfiles.ts` | Per-lead ECG morphology (`qrs`, `initial`, `terminal`, `width`, `notch`) for all 12 leads, per origin |
| `modelConfigs.ts` | Per-model config: file, hidden meshes, scale/offset, `hotspotPositions`; exports `activeModelId` |

**Hotspot positions:** the positions actually rendered come from the active model's `hotspotPositions` in `modelConfigs.ts` (`HeartViewer.tsx` overrides each origin's `hotspotPosition` with them). The `hotspotPosition` field in `pvcOrigins.ts` is a legacy default, not the live value.

### The 23 origin IDs must stay in sync across all three files

- RVOT: `rvot-septal`, `rvot-freewall`, `rvot-anterior`, `rvot-posterior`
- LVOT: `lvot-lcc`, `lvot-rcc`, `lvot-lcc-rcc`
- Mitral: `mitral-anterior`, `mitral-posterior`, `mitral-lateral`
- Tricuspid: `tricuspid-septal`, `tricuspid-anterior`, `tricuspid-posterior`
- LV papillary: `papillary-anterolateral`, `papillary-posteromedial`
- RV papillary: `papillary-rv-anterior`, `papillary-rv-posterior`, `papillary-rv-septal`
- LV summit: `lv-summit-gcv`, `lv-summit-aiv`
- Other: `his-bundle`, `moderator-band`, `crux`

Adding/removing/renaming an origin means touching `pvcOrigins.ts`, `ecgProfiles.ts`, **and** every `hotspotPositions` map in `modelConfigs.ts` (use `blankHotspots()` for unmapped models), then updating this list, `README.md`, and `REFERENCES.md`. The build will not catch a missing ID in all places, so check by hand (each file should have 23).

## 3D models

Only one model is active and mapped: `university-of-dundee-interior-heart-high-detail.glb` (~10 MB, Draco-compressed, in `public/models/`). The model switcher UI is disabled on EP physician guidance (one well-mapped model beats several partial ones). Other configs remain in `modelConfigs.ts` with blank hotspots for future use.

- Compressed `.glb` files in `public/models/` are tracked in git. Large uncompressed originals, `.zip`, `.gltf`, `.bin`, and `textures/` are gitignored; don't commit them. `.vercelignore` excludes the originals from deploys.
- To add a model: drop the GLB in `public/models/`, add a config in `modelConfigs.ts`, map all 23 hotspots via Mapping Mode, then re-enable the selector in `HeartViewer.tsx`. See `heart-models.md` and `Guide-3D-Model-Preparation.md`.
- Mapping Mode ("Edit Mappings" in the right panel): click the surface, assign an origin, then "Copy mappings as JSON" and paste into `modelConfigs.ts`.

## ECG rendering

`ECGPanel.tsx` draws schematic ECGs from the hardcoded literature-derived profiles in `ecgProfiles.ts`. They are labeled schematic pending physician validation. `ecgImage` in `pvcOrigins.ts` is `null` for all entries (real images are not yet sourced; the `public/ecg/` directory mentioned in older docs does not exist). Primary sources: Dixit 2003, Yamada 2008/2010, Tada 2005/2007, Enriquez 2017, Sadek 2015.

## References (mandatory sync)

`REFERENCES.md` is the collated bibliography. Any change to a citation anywhere must be mirrored there:

```
pvcOrigins.ts (references[])   ─┐
ecgProfiles.ts (header comments)├─▶ REFERENCES.md
heart-models.md (mapping refs)  ─┘
```

Add a row (key, full citation, DOI, "Used By" origins) to the right topic table, and verify that the DOI resolves. `pvcOrigins.ts` is the source of truth for per-origin citations.

## Code conventions

- Functional React components, hooks, inline styles, TypeScript strict.
- Buttons take `data-tip="…"`, not `title`: `Tooltips.tsx` shows it at once. Icon-only buttons also need `aria-label`.
- All clinical content lives in `src/data/`, never hardcoded in components.
- Prefer small, focused changes; match the surrounding style. Don't add dependencies without need (they must be in `package.json`; Vercel installs from it).
- Never commit secrets or `.env*` files. `.claude/settings.local.json` is local-only.

## Documentation map

- `AGENTS.md` (this file) / `CLAUDE.md` — agent context
- `README.md` — setup and user-facing docs
- `REFERENCES.md` — complete bibliography
- `PVC-Heart-Visualization-Project-Plan.md` — plan, architecture, progress log
- `Guide-3D-Model-Preparation.md` — preparing heart models
- `heart-models.md` — model download links, ECG references, mapping guide

## Status

**Done:** 3D viewer (load, controls, visual settings); 23 origins with citations; literature-derived ECG profiles for all 23; mapping mode; per-model config system; collapsible/resizable panels; fly-to-hotspot; hover highlight + auto-scroll; ECG modal; Vercel deployment; `REFERENCES.md`; stacked layout for phones and upright tablets (checked in an emulated browser only).

**Remaining:** hand control: try live on real hardware, add first-run guidance, test across people and cameras; the viewer redraws continuously even when nothing moves (hot laptops); EP physician validation of all 23 entries (all `draft`); real ECG images; hotspot position refinement; landing/intro page; phones: try on a real device, landscape layout, larger hotspot tap targets; cross-sectional heart model; clean up the lint baseline; the production JS bundle is ~1.4 MB (Vite warns above 500 kB; consider code-splitting).
