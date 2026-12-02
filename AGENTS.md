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
npm run preview   # serve dist/
```

There is **no test suite**. Verification = `npm run build` passing (strict TypeScript) plus checking the change in the running app.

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
└── components/ResizablePanel.tsx  Collapsible horizontal split panel
```

R3F conventions: `useFrame` for animation, `useGLTF` for models, `forwardRef` + `useImperativeHandle` for imperative camera control. Components are functional with hooks.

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

**Done:** 3D viewer (load, controls, visual settings); 23 origins with citations; literature-derived ECG profiles for all 23; mapping mode; per-model config system; collapsible/resizable panels; fly-to-hotspot; hover highlight + auto-scroll; ECG modal; Vercel deployment; `REFERENCES.md`.

**Remaining:** EP physician validation of all 23 entries (all `draft`); real ECG images; hotspot position refinement; landing/intro page; mobile-responsive layout; cross-sectional heart model; clean up the lint baseline; the production JS bundle is ~1.4 MB (Vite warns above 500 kB; consider code-splitting).
