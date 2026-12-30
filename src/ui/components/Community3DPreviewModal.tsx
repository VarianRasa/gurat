import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  Box,
  Download,
  FolderOpen,
  Loader2,
  RotateCcw,
  RotateCw,
  X,
} from 'lucide-react';
import { getBrushPreset } from '../../engine/brushes/BrushPresets';
import { BrushTextureFactory } from '../../engine/brushes/BrushTextureFactory';
import {
  buildStrokeGeometry,
  hasBrushColorDynamics,
} from '../../engine/brushes/StrokeGeometryBuilder';
import { StrokeMaterialFactory } from '../../engine/brushes/StrokeMaterialFactory';
import { CanvasPlaneManager } from '../../engine/canvases/CanvasPlaneManager';
import { CameraRig } from '../../engine/core/CameraRig';
import type {
  CameraState,
  CustomBrushDefinition,
  GroupData,
  GuratProject,
} from '../../engine/core/types';
import { buildFillGeometry } from '../../engine/fills/FillGeometryBuilder';

export interface Community3DPreviewModalProps {
  open: boolean;
  title: string;
  authorName: string;
  authorUsername?: string;
  project: GuratProject | null;
  strokeCount?: number;
  fillCount?: number;
  isOpening?: boolean;
  isDownloading?: boolean;
  onClose: () => void;
  onOpenInStudio: () => void;
  onDownloadGurat: () => void;
}

const DEFAULT_PREVIEW_BG = '#f5f5f7';
const AUTO_SPIN_SPEED_RAD = 0.52;
const HEX_BG_RE = /^#[0-9a-fA-F]{6}$/;

function resolveGroupVisibility(
  groupId: string,
  groupMap: Map<string, GroupData>,
): { visible: boolean; opacity: number } {
  let cursor = groupMap.get(groupId);
  let opacity = 1;
  const visited = new Set<string>();
  while (cursor && !visited.has(cursor.id)) {
    visited.add(cursor.id);
    if (!cursor.visible) return { visible: false, opacity: 0 };
    const safeOpacity = Number.isFinite(cursor.opacity)
      ? Math.max(0, Math.min(1, cursor.opacity))
      : 1;
    opacity *= safeOpacity;
    cursor = cursor.parentId ? groupMap.get(cursor.parentId) : undefined;
  }
  return { visible: opacity > 0.005, opacity };
}

function resolveCanvasLayerVisibility(
  project: GuratProject,
  canvasId: string | null | undefined,
  layerId: string | null | undefined,
): { visible: boolean; opacity: number } {
  if (!canvasId) return { visible: true, opacity: 1 };
  const canvas = project.canvases.find((c) => c.id === canvasId);
  if (!canvas) return { visible: true, opacity: 1 };
  if (!canvas.visible) return { visible: false, opacity: 0 };
  if (layerId) {
    const layer = canvas.layers.find((l) => l.id === layerId);
    if (layer) {
      if (!layer.visible) return { visible: false, opacity: 0 };
      const safeOpacity = Number.isFinite(layer.opacity)
        ? Math.max(0, Math.min(1, layer.opacity))
        : 1;
      return { visible: safeOpacity > 0.005, opacity: safeOpacity };
    }
  }
  return { visible: true, opacity: 1 };
}

function computeInitialCameraState(
  sceneRoot: THREE.Object3D,
  project: GuratProject,
): CameraState {
  sceneRoot.updateMatrixWorld(true);
  const box = new THREE.Box3();
  sceneRoot.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.visible) {
      const geom = obj.geometry;
      if (geom && geom.getAttribute('position')?.count > 0) {
        geom.computeBoundingBox();
        if (geom.boundingBox) {
          const worldBox = geom.boundingBox.clone().applyMatrix4(obj.matrixWorld);
          box.union(worldBox);
        }
      }
    }
  });

  if (box.isEmpty()) {
    return {
      target: [...project.camera.target],
      azimuth: project.camera.azimuth,
      polar: project.camera.polar,
      distance: project.camera.distance,
      fov: project.camera.fov,
    };
  }

  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);
  const radius = Math.max(0.5, size.length() * 0.5);
  const fovDeg = Number.isFinite(project.camera.fov)
    ? Math.max(20, Math.min(75, project.camera.fov))
    : 38;
  const halfFovRad = THREE.MathUtils.degToRad(fovDeg * 0.5);
  const distance = Math.max(2.2, Math.min(60, (radius / Math.sin(halfFovRad)) * 1.18));

  return {
    target: [center.x, center.y, center.z],
    azimuth: Number.isFinite(project.camera.azimuth) ? project.camera.azimuth : Math.PI / 4,
    polar: Number.isFinite(project.camera.polar) ? project.camera.polar : Math.PI / 3,
    distance,
    fov: fovDeg,
  };
}

function isDarkHex(hex: string): boolean {
  const clean = hex.slice(1);
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b < 120;
}

export function Community3DPreviewModal({
  open,
  title,
  authorName,
  authorUsername,
  project,
  strokeCount,
  fillCount,
  isOpening = false,
  isDownloading = false,
  onClose,
  onOpenInStudio,
  onDownloadGurat,
}: Community3DPreviewModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const cameraRigRef = useRef<CameraRig | null>(null);
  const initialCameraRef = useRef<CameraState | null>(null);
  const autoSpinRef = useRef(true);
  const draggingRef = useRef(false);
  const pointerIdRef = useRef<number | null>(null);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);

  const [autoSpin, setAutoSpin] = useState(true);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  const resolvedStrokeCount = strokeCount ?? project?.strokes.length ?? 0;
  const resolvedFillCount = fillCount ?? project?.fills?.length ?? 0;

  const displayAuthor = useMemo(() => {
    if (authorUsername) {
      return `${authorName} (@${authorUsername})`;
    }
    return authorName;
  }, [authorName, authorUsername]);

  useEffect(() => {
    autoSpinRef.current = autoSpin;
  }, [autoSpin]);

  // Reset spin state each time a new preview opens
  useEffect(() => {
    if (open) {
      setAutoSpin(true);
      autoSpinRef.current = true;
      setWebglUnavailable(false);
    }
  }, [open, project?.id]);

  // Capture-phase Escape so only this viewer closes, leaving Community Hub open underneath
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  // Mount isolated read-only Three.js renderer with full disposal on close/unmount
  useEffect(() => {
    if (!open || !project) return;
    const canvas = canvasRef.current;
    const container = viewportRef.current;
    if (!canvas || !container) return;

    let gl: WebGLRenderingContext | WebGL2RenderingContext | null = null;
    try {
      gl = canvas.getContext('webgl2', { antialias: true, alpha: false }) ??
        canvas.getContext('webgl', { antialias: true, alpha: false });
    } catch {
      gl = null;
    }

    if (!gl) {
      setWebglUnavailable(true);
      return;
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        context: gl,
        antialias: true,
        alpha: false,
        powerPreference: 'low-power',
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    setWebglUnavailable(false);
    const bgHex = HEX_BG_RE.test(project.environment.backgroundColor)
      ? project.environment.backgroundColor
      : DEFAULT_PREVIEW_BG;
    const darkBg = isDarkHex(bgHex);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(bgHex);

    const rect = container.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width || 640));
    const height = Math.max(1, Math.round(rect.height || 420));

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    const cameraRig = new CameraRig(width / height);
    cameraRig.resize(width, height);
    cameraRigRef.current = cameraRig;

    // Studio lighting matching project light direction
    const ambient = new THREE.AmbientLight(0xffffff, darkBg ? 0.62 : 0.78);
    scene.add(ambient);

    const keyAz = Number.isFinite(project.environment.lightAzimuth)
      ? project.environment.lightAzimuth
      : Math.PI / 4;
    const keyEl = Number.isFinite(project.environment.lightElevation)
      ? project.environment.lightElevation
      : Math.PI / 3;
    const keyLight = new THREE.DirectionalLight(0xffffff, darkBg ? 1.45 : 1.25);
    keyLight.position.set(
      12 * Math.sin(keyEl) * Math.sin(keyAz),
      12 * Math.cos(keyEl) + 4,
      12 * Math.sin(keyEl) * Math.cos(keyAz),
    );
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(darkBg ? 0x93c5fd : 0xdbeafe, 0.45);
    rimLight.position.set(-8, 5, -10);
    scene.add(rimLight);

    const textures = new BrushTextureFactory();
    const materialFactory = new StrokeMaterialFactory(textures);
    materialFactory.setToonEnabled(Boolean(project.environment.toonShading));

    const customBrushMap = new Map<string, CustomBrushDefinition>();
    for (const brush of project.customBrushes ?? []) {
      if (brush && typeof brush.id === 'string') {
        customBrushMap.set(brush.id, brush);
      }
    }

    const groupMap = new Map<string, GroupData>();
    for (const g of project.groups) {
      groupMap.set(g.id, g);
    }

    const canvasManager = new CanvasPlaneManager();
    canvasManager.hydrate({
      canvases: project.canvases ?? [],
      activeCanvasId: null,
    });
    canvasManager.root.traverse((obj) => {
      if (obj.name.endsWith('-overlay')) {
        obj.visible = false;
      }
    });

    const contentRoot = new THREE.Group();
    const strokesRoot = new THREE.Group();
    contentRoot.add(canvasManager.root);
    contentRoot.add(strokesRoot);
    scene.add(contentRoot);

    const geometries: THREE.BufferGeometry[] = [];

    for (const stroke of project.strokes) {
      const groupState = resolveGroupVisibility(stroke.groupId, groupMap);
      if (!groupState.visible) continue;
      const layerState = resolveCanvasLayerVisibility(
        project,
        stroke.canvasId,
        stroke.canvasLayerId,
      );
      if (!layerState.visible) continue;

      const preset = customBrushMap.get(stroke.brushId) ?? getBrushPreset(stroke.brushId);
      const geometry = buildStrokeGeometry(stroke, preset);
      geometries.push(geometry);
      const hasPointColor =
        Boolean(geometry.userData.guratHasPointColor) ||
        hasBrushColorDynamics(stroke.material, preset);
      const material = materialFactory.createMaterial(
        stroke.material,
        preset.grainTextureId,
        preset.customTipDataUrl,
        true,
        hasPointColor,
      );
      materialFactory.applyRenderModifiers(
        material,
        stroke.material.opacity,
        groupState.opacity * layerState.opacity,
        false,
      );
      const mesh = new THREE.Mesh(geometry, material);

      const canvasGroup = stroke.canvasId
        ? canvasManager.getCanvasGroup(stroke.canvasId)
        : undefined;
      if (canvasGroup && stroke.canvasId) {
        mesh.position.z = canvasManager.getLayerZOffset(
          stroke.canvasId,
          stroke.canvasLayerId ?? '',
          false,
        );
        canvasGroup.add(mesh);
      } else {
        strokesRoot.add(mesh);
      }
    }

    for (const fill of project.fills ?? []) {
      const groupState = resolveGroupVisibility(fill.groupId, groupMap);
      if (!groupState.visible) continue;
      const layerState = resolveCanvasLayerVisibility(
        project,
        fill.canvasId,
        fill.canvasLayerId,
      );
      if (!layerState.visible) continue;

      const geometry = buildFillGeometry(fill);
      geometries.push(geometry);
      const material = materialFactory.createMaterial(
        fill.material,
        'solid',
        undefined,
        false,
        false,
      );
      materialFactory.applyRenderModifiers(
        material,
        fill.material.opacity,
        groupState.opacity * layerState.opacity,
        false,
      );
      const mesh = new THREE.Mesh(geometry, material);

      const canvasGroup = fill.canvasId
        ? canvasManager.getCanvasGroup(fill.canvasId)
        : undefined;
      if (canvasGroup && fill.canvasId) {
        mesh.position.z = canvasManager.getLayerZOffset(
          fill.canvasId,
          fill.canvasLayerId ?? '',
          true,
        );
        canvasGroup.add(mesh);
      } else {
        strokesRoot.add(mesh);
      }
    }

    let gridHelper: THREE.GridHelper | null = null;
    if (project.environment.showGrid) {
      gridHelper = new THREE.GridHelper(
        10,
        10,
        darkBg ? 0x3b4252 : 0xcbd5e1,
        darkBg ? 0x252b36 : 0xe2e8f0,
      );
      const gridMat = gridHelper.material;
      const mats = Array.isArray(gridMat) ? gridMat : [gridMat];
      const gridOpacity = Math.max(
        0.08,
        Math.min(0.55, project.environment.gridOpacity || 0.3),
      );
      for (const m of mats) {
        m.transparent = true;
        m.opacity = gridOpacity;
      }
      scene.add(gridHelper);
    }

    const initialState = computeInitialCameraState(contentRoot, project);
    initialCameraRef.current = initialState;
    cameraRig.setState(initialState);

    const onContextLost = (event: Event) => {
      event.preventDefault();
      setWebglUnavailable(true);
    };
    canvas.addEventListener('webglcontextlost', onContextLost);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const w = Math.max(1, Math.round(entry.contentRect.width));
        const h = Math.max(1, Math.round(entry.contentRect.height));
        renderer.setSize(w, h, false);
        cameraRig.resize(w, h);
      });
      resizeObserver.observe(container);
    }

    let rafId = 0;
    let lastTime = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      if (autoSpinRef.current && !draggingRef.current) {
        const current = cameraRig.getState();
        cameraRig.setState({
          ...current,
          azimuth: current.azimuth + AUTO_SPIN_SPEED_RAD * dt,
        });
      } else {
        cameraRig.update(dt);
      }
      renderer.render(scene, cameraRig.camera);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      canvas.removeEventListener('webglcontextlost', onContextLost);
      cameraRigRef.current = null;
      initialCameraRef.current = null;
      draggingRef.current = false;
      pointerIdRef.current = null;
      lastPointerRef.current = null;

      for (const geometry of geometries) {
        geometry.dispose();
      }
      if (gridHelper) {
        gridHelper.geometry.dispose();
        const mats = Array.isArray(gridHelper.material)
          ? gridHelper.material
          : [gridHelper.material];
        for (const mat of mats) {
          mat.dispose();
        }
      }
      canvasManager.dispose();
      materialFactory.dispose();
      textures.dispose();
      renderer.dispose();
    };
  }, [open, project]);

  if (!open) return null;

  const controlsDisabled = webglUnavailable || !project;

  const handleResetView = () => {
    if (cameraRigRef.current && initialCameraRef.current) {
      cameraRigRef.current.setState(initialCameraRef.current);
    }
  };

  const endDrag = (el?: HTMLCanvasElement | null, pid?: number) => {
    if (el && pid !== undefined && typeof el.releasePointerCapture === 'function') {
      try {
        if (!el.hasPointerCapture || el.hasPointerCapture(pid)) {
          el.releasePointerCapture(pid);
        }
      } catch {
        // ignore unsupported environments
      }
    }
    draggingRef.current = false;
    pointerIdRef.current = null;
    lastPointerRef.current = null;
  };

  return (
    <div
      className="fixed inset-0 z-[55] flex items-center justify-center bg-black/55 p-3 backdrop-blur-sm sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Interactive 3D Preview"
        className="studio-popover flex h-[min(86vh,720px)] w-[min(920px,100%)] flex-col overflow-hidden rounded-[26px]"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--studio-divider)] px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="truncate text-[15.5px] font-semibold tracking-tight text-[var(--studio-fg)]">
              {title}
            </h2>
            <p className="truncate text-[12px] text-[var(--studio-fg-muted)]">
              {displayAuthor} · {resolvedStrokeCount}{' '}
              {resolvedStrokeCount === 1 ? 'stroke' : 'strokes'}
              {resolvedFillCount > 0
                ? ` · ${resolvedFillCount} ${resolvedFillCount === 1 ? 'fill' : 'fills'}`
                : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close 3D preview"
            className="studio-btn shrink-0"
          >
            <X className="h-4 w-4" strokeWidth={1.85} />
          </button>
        </div>

        {/* 3D Viewport / Fallback */}
        <div
          ref={viewportRef}
          className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[var(--studio-canvas)]"
        >
          {webglUnavailable || !project ? (
            <div className="flex max-w-md flex-col items-center gap-4 px-6 py-10 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] text-[var(--studio-fg-muted)]">
                <Box className="h-7 w-7" strokeWidth={1.6} />
              </div>
              <div>
                <h3 className="text-[15px] font-semibold tracking-tight text-[var(--studio-fg)]">
                  3D WebGL preview unavailable
                </h3>
                <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--studio-fg-muted)]">
                  Open this artwork directly in Studio or download the editable .gurat file to inspect it in 3D.
                </p>
              </div>
              <dl className="grid w-full grid-cols-3 gap-2 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3 text-center">
                <div>
                  <dt className="text-[10.5px] uppercase tracking-wider text-[var(--studio-fg-muted)]">
                    Strokes
                  </dt>
                  <dd className="mt-0.5 text-[14px] font-semibold tabular-nums text-[var(--studio-fg)]">
                    {resolvedStrokeCount}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10.5px] uppercase tracking-wider text-[var(--studio-fg-muted)]">
                    Fills
                  </dt>
                  <dd className="mt-0.5 text-[14px] font-semibold tabular-nums text-[var(--studio-fg)]">
                    {resolvedFillCount}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[10.5px] uppercase tracking-wider text-[var(--studio-fg-muted)]">
                    Author
                  </dt>
                  <dd className="mt-0.5 truncate text-[13px] font-semibold text-[var(--studio-fg)]">
                    {authorName}
                  </dd>
                </div>
              </dl>
            </div>
          ) : (
            <canvas
              ref={canvasRef}
              aria-label={`Interactive 3D canvas for ${title}`}
              onPointerDown={(e) => {
                e.preventDefault();
                pointerIdRef.current = e.pointerId;
                lastPointerRef.current = { x: e.clientX, y: e.clientY };
                draggingRef.current = true;
                if (typeof e.currentTarget.setPointerCapture === 'function') {
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // ignore
                  }
                }
              }}
              onPointerMove={(e) => {
                if (!draggingRef.current || pointerIdRef.current !== e.pointerId) return;
                const last = lastPointerRef.current;
                if (!last) return;
                const dx = e.clientX - last.x;
                const dy = e.clientY - last.y;
                lastPointerRef.current = { x: e.clientX, y: e.clientY };
                cameraRigRef.current?.orbit(dx, dy);
              }}
              onPointerUp={(e) => {
                if (pointerIdRef.current === e.pointerId) {
                  endDrag(e.currentTarget, e.pointerId);
                }
              }}
              onPointerCancel={(e) => {
                if (pointerIdRef.current === e.pointerId) {
                  endDrag(e.currentTarget, e.pointerId);
                }
              }}
              onLostPointerCapture={() => endDrag()}
              onWheel={(e) => {
                e.preventDefault();
                cameraRigRef.current?.zoom(e.deltaY);
              }}
              className="h-full w-full cursor-grab touch-none active:cursor-grabbing"
            />
          )}

          {!webglUnavailable && project ? (
            <p className="pointer-events-none absolute bottom-3 left-4 rounded-full bg-[var(--studio-surface)] px-3 py-1 text-[11px] font-medium text-[var(--studio-fg-muted)] backdrop-blur-md">
              Drag to orbit · Scroll to zoom
            </p>
          ) : null}
        </div>

        {/* Footer Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--studio-divider)] px-4 py-3 sm:px-5">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={controlsDisabled}
              aria-pressed={autoSpin}
              onClick={() => setAutoSpin((prev) => !prev)}
              title={controlsDisabled ? 'WebGL preview unavailable' : 'Toggle automatic turntable rotation'}
              className={`studio-chip min-h-10 gap-1.5 px-3 ${
                autoSpin && !controlsDisabled ? 'studio-chip-active' : 'border border-[var(--studio-border)]'
              }`}
            >
              <RotateCw className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} />
              <span>Auto-Spin</span>
            </button>
            <button
              type="button"
              disabled={controlsDisabled}
              onClick={handleResetView}
              title={controlsDisabled ? 'WebGL preview unavailable' : 'Reset preview camera'}
              className="studio-chip min-h-10 gap-1.5 border border-[var(--studio-border)] px-3"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} />
              <span>Reset View</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={isDownloading}
              onClick={onDownloadGurat}
              className="studio-chip min-h-10 gap-1.5 border border-[var(--studio-border)] px-3.5"
            >
              {isDownloading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
              ) : (
                <Download className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} />
              )}
              <span>Download .gurat</span>
            </button>
            <button
              type="button"
              disabled={isOpening}
              onClick={onOpenInStudio}
              className="studio-chip studio-chip-active min-h-10 gap-1.5 px-4 font-semibold"
            >
              {isOpening ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
              ) : (
                <FolderOpen className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} />
              )}
              <span>Open in Studio</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
