# Hybrid Studio Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox tracking.

**Goal:** Edit one spatial illustration across Draw, Vector, Pixel and Comic.

**Architecture:** Keep one scene and one command history. Compose editing modules through GuratEngine. Integrate task 10 with each persisted feature.

**Tech Stack:** Three.js, React, TypeScript, Zustand, Cloudflare, Vitest.

**Spec:** ../specs/2027-01-01-modular-hybrid-studio-design.md

## Global Constraints

One 3D canvas, local view state, editable sources, legacy projects, touch and stylus, offline saves, read-only viewers. Pixel edits leave spatial gaps empty. Panel frames stay fixed during timeline playback.

## Review Focus

Horizontal planes, interrupted gestures, stroke seams after node edits, deleted panel sources and duplicate remote operations.

### Task 1. Focus Plane

Files: src/engine/core/CameraRig.ts, src/engine/core/GuratEngine.ts, src/ui/components/CanvasesRail.tsx
Interface: `focusPlane(group: THREE.Object3D, width: number, height: number): void, exitPlaneFocus(): void`

- [ ] Write tests/studio/task1.test.ts including `expect(rig.getState()).toEqual(before)`
- [ ] Run `npm test -- tests/studio/task1.test.ts` and confirm failure.
- [ ] Fit all four corners in portrait and landscape, including horizontal hinged planes. Restore camera after orbit and exit.
- [ ] Repeat the command and verify passing tests and production build.
- [ ] Commit scoped changes for Focus Plane.

### Task 2. Studio input

Files: src/engine/core/StudioController.ts, src/App.tsx
Interface: `switchStudio(id: StudioId): boolean`

- [ ] Write tests/studio/task2.test.ts including `expect(controller.switchStudio("vector")).toBe(false)`
- [ ] Run `npm test -- tests/studio/task2.test.ts` and confirm failure.
- [ ] Block unresolved paths, commit valid gestures once, cancel empty gestures. Scope shortcuts and toolbar preferences, preserve pressure and camera.
- [ ] Repeat the command and verify passing tests and production build.
- [ ] Commit scoped changes for Studio input.

### Task 3. Project data

Files: src/storage/GuratSerializer.ts, src/engine/core/types.ts
Interface: `validateStudioData(input: unknown): StudioData`

- [ ] Write tests/studio/task3.test.ts including `expect(validateStudioData(undefined).paths).toEqual([])`
- [ ] Run `npm test -- tests/studio/task3.test.ts` and confirm failure.
- [ ] Migrate legacy scenes, reject dangling references, atomically store assets before manifest.
- [ ] Repeat the command and verify passing tests and production build.
- [ ] Commit scoped changes for Project data.

### Task 4. Vector paths

Files: src/engine/vector/VectorPath.ts, src/engine/core/GuratEngine.ts
Interface: `samplePath(path: VectorPath): StrokePoint[]`

- [ ] Write tests/studio/task4.test.ts including `expect(samples.at(-1)?.position).toEqual(end)`
- [ ] Run `npm test -- tests/studio/task4.test.ts` and confirm failure.
- [ ] Adaptive cubic sampling with stable IDs, plane or spatial Pen, Pencil, Node, Move and pivot. Preserve original samples on conversion.
- [ ] Repeat the command and verify passing tests and production build.
- [ ] Commit scoped changes for Vector paths.

### Task 5. Vector operations

Files: src/engine/vector/PathOperations.ts
Interface: `splitPath(path: VectorPath, segment: number, t: number): VectorPath[]`

- [ ] Write tests/studio/task5.test.ts including `expect(parts[0].nodes.at(-1)?.position).toEqual(parts[1].nodes[0].position)`
- [ ] Run `npm test -- tests/studio/task5.test.ts` and confirm failure.
- [ ] Split by de Casteljau, retain paint anchors, widths and brush styles. Cover corner, gradient, transparency, text, measure, style transfer, parametric shapes and coplanar fill, contour, crop and boolean operations with projection preview.
- [ ] Repeat the command and verify passing tests and production build.
- [ ] Commit scoped changes for Vector operations.

### Task 6. Surface paint

Files: src/engine/pixel/SurfacePaint.ts
Interface: `paint(dab: Dab, hits: SurfaceHit[]): TileDelta[]`

- [ ] Write tests/studio/task6.test.ts including `expect(paint(dab, [])).toEqual([])`
- [ ] Run `npm test -- tests/studio/task6.test.ts` and confirm failure.
- [ ] Check occlusion, volume, selection, locks and seams on ribbon, tube, bristle and dab. Map barycentrics to sparse tiles. Test node changes before expanding tools.
- [ ] Repeat the command and verify passing tests and production build.
- [ ] Commit scoped changes for Surface paint.

### Task 7. Pixel edits

Files: src/engine/pixel/PixelTools.ts
Interface: `applyTool(tool: PixelTool, sample: PaintSample): PaintSample`

- [ ] Write tests/studio/task7.test.ts including `expect(erased.color).toEqual(original.color)`
- [ ] Run `npm test -- tests/studio/task7.test.ts` and confirm failure.
- [ ] Test Smudge, Blur, Clone, Healing, Mixer, Eraser on old and new strokes and planes. Preserve source under masks, intensity, reset. Include saturation, sharpen, replacement, dodge/burn and selection.
- [ ] Repeat the command and verify passing tests and production build.
- [ ] Commit scoped changes for Pixel edits.

### Task 8. Comic pages

Files: src/engine/comic/ComicDocument.ts, src/ui/components/ComicStudio.tsx
Interface: `capturePanel(camera: CameraState, frame: number): ComicPanel`

- [ ] Write tests/studio/task8.test.ts including `expect(panel.frame).toBe(12)`
- [ ] Run `npm test -- tests/studio/task8.test.ts` and confirm failure.
- [ ] Test timeline changes, live and frozen panels, missing sources, camera roundtrip, split polygons, chapters, page geometry, reading order, text, balloons, frames, SFX and tones.
- [ ] Repeat the command and verify passing tests and production build.
- [ ] Commit scoped changes for Comic pages.

### Task 9. Variations

Files: src/engine/comic/SceneVariation.ts
Interface: `resolveVariation(scene: SceneData, variation: Variation): SceneData`

- [ ] Write tests/studio/task9.test.ts including `expect(base.groups).toEqual(original.groups)`
- [ ] Run `npm test -- tests/studio/task9.test.ts` and confirm failure.
- [ ] Override only changed properties, deep-copy independent dependencies and remap IDs. Verify two poses inherit background edits.
- [ ] Repeat the command and verify passing tests and production build.
- [ ] Commit scoped changes for Variations.

### Task 10. History and collaboration

Files: src/engine/core/CommandHistory.ts, src/engine/collab/CollabClient.ts, workers/collab/src/index.ts
Interface: `applyStudioOperation(op: StudioOperation): ApplyResult`

- [ ] Write tests/studio/task10.test.ts including `expect(replay.revision).toBe(first.revision)`
- [ ] Run `npm test -- tests/studio/task10.test.ts` and confirm failure.
- [ ] Integrate each module as introduced. Cover viewer denial, old clients, private asset references, previews, retry deduplication, conflict copies and local undo after remote edit.
- [ ] Repeat the command and verify passing tests and production build.
- [ ] Commit scoped changes for History and collaboration.

### Task 11. Publication

Files: src/engine/comic/ComicExport.ts
Interface: `exportPages(book: ComicDocument, options: ExportOptions): Promise<Blob[]>`

- [ ] Write tests/studio/task11.test.ts including `expect(strips.reduce((sum,s)=>sum+s.height,0)).toBe(height)`
- [ ] Run `npm test -- tests/studio/task11.test.ts` and confirm failure.
- [ ] Render one page at a time, verify bleed, DPI, PDF, PNG, JPEG and Webtoon. Measure desktop/tablet memory and frame time against Draw, offline reopen and two-editor reconnect.
- [ ] Repeat the command and verify passing tests and production build.
- [ ] Commit scoped changes for Publication.
