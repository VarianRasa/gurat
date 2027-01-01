import * as THREE from 'three';

import { makePortrait } from './portrait';
type Settings = { mode: 'orbit' | 'draw'; color: string; size: number };
const palette = [0x3658ff, 0xb79aff, 0xff6857, 0xffe9ce];

function ribbon(index: number) {
  const points = Array.from({ length: 120 }, (_, i) => {
    const t = (i / 119) * Math.PI * 2.6 + index * 1.9;
    const radius = 2.1 + 0.57 * Math.cos(2.4 * t);
    return new THREE.Vector3(
      radius * Math.cos(t),
      0.84 * radius * Math.sin(t) + index * 0.14 - 0.35,
      0.97 * Math.sin(2.4 * t) + (index - 1.5) * 0.22,
    );
  });
  const curve = new THREE.CatmullRomCurve3(points);
  const geometry = new THREE.TubeGeometry(curve, 160, 0.23, 24, false);
  const position = geometry.attributes.position;
  const colors: number[] = [];
  const base = new THREE.Color(palette[index]);
  const color = new THREE.Color();
  for (let step = 0; step <= 160; step++) {
    const progress = step / 160;
    const center = curve.getPointAt(progress);
    const taper = 0.14 + 0.86 * Math.pow(Math.sin(Math.PI * progress), 0.31);
    for (let edge = 0; edge <= 24; edge++) {
      const vertex = step * 25 + edge;
      position.setXYZ(vertex,
        center.x + (position.getX(vertex) - center.x) * taper,
        center.y + (position.getY(vertex) - center.y) * taper,
        center.z + (position.getZ(vertex) - center.z) * taper);
      color.copy(base).multiplyScalar(0.80 + 0.24 * Math.cos(edge * Math.PI / 4)
        + 0.14 * Math.sin(17 * progress + edge * 0.23));
      colors.push(color.r, color.g, color.b);
    }
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.37, metalness: 0.20,
  }));
  mesh.rotation.set((index - 1.5) * 0.20, (index - 1.5) * 0.22, index * 0.36 - 0.60);
  mesh.position.x = (index - 1.5) * 0.14;
  mesh.scale.setScalar(1 - index * 0.065);
  return mesh;
}

function disposeObject(object: THREE.Object3D) {
  object.traverse((child) => {
    if (child instanceof THREE.Mesh || child instanceof THREE.Line || child instanceof THREE.Points) {
      child.geometry.dispose();
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      materials.forEach((material: THREE.Material) => material.dispose());
    }
  });
}

export function mountScene(
  host: HTMLDivElement,
  readSettings: () => Settings,
  onStrokeCount?: (count: number) => void,
) {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.65));
  renderer.domElement.setAttribute('aria-hidden', 'true');
  host.append(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1, 1, 60);
  camera.position.set(0, 0.18, 9.5);
  camera.lookAt(0, 0, 0);
  scene.add(new THREE.HemisphereLight(0xe6edff, 0x242b57, 2.3));
  const key = new THREE.DirectionalLight(0xffeedc, 3);
  key.position.set(2, 6, 5);
  const rim = new THREE.DirectionalLight(0x7691ff, 3.4);
  rim.position.set(-3, -1, -4);
  scene.add(key, rim);

  const stage = new THREE.Group();
  const ink = new THREE.Group();
  scene.add(stage);
  stage.add(ink);
  const ribbons = new THREE.Group();
  for (let i = 0; i < palette.length; i++) ribbons.add(ribbon(i));
  const mascot = makePortrait();
  ribbons.visible = false;
  stage.add(mascot, ribbons);

  const guide = new THREE.Group();
  for (let index = 0; index < 3; index++) {
    const orbit = new THREE.EllipseCurve(0, 0, 3.08, 1.68).getPoints(128);
    const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(orbit),
      new THREE.LineDashedMaterial({ color: 0x7e89bc, transparent: true, opacity: 0.38, dashSize: 0.08, gapSize: 0.085 }));
    line.computeLineDistances();
    line.rotation.set(index * 0.71, -index * 0.51, index * 0.62 - 0.44);
    guide.add(line);
  }
  const grid = new THREE.GridHelper(18, 24, 0x4e5a8c, 0x273358);
  grid.position.y = -2.30;
  scene.add(grid);
  stage.add(guide);

  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const tilt = new THREE.Vector2();
  const hover = new THREE.Vector2();
  const mouse = new THREE.Vector2();
  const ray = new THREE.Raycaster();
  const paper = new THREE.Plane(new THREE.Vector3(0, 0, 1), -2.6);
  let gesture: { id: number; x: number; y: number; stroke?: THREE.Vector3[]; mesh?: THREE.Mesh; radius?: number } | null = null;
  let frame = 0;
  let visible = true;
  let previousTime = 0;
  let motionTime = 0;
  let dirty = true;

  function animate(time: number) {
    frame = 0;
    if (!visible || document.hidden) return;
    const dt = Math.min((time - previousTime) / 1000, 0.05);
    previousTime = time;
    if (!reduce.matches && motionTime < 4 && !gesture?.stroke) motionTime += dt;
    const damping = reduce.matches ? 1 : 1 - Math.exp(-9 * dt);
    if (!gesture?.stroke) {
      stage.rotation.x += (tilt.y + hover.y * 0.14 - stage.rotation.x) * damping;
      stage.rotation.y += (tilt.x + hover.x * 0.23 + Math.sin(motionTime * 0.58) * 0.18 - stage.rotation.y) * damping;
      stage.position.y = Math.sin(motionTime * 1.1) * 0.09;
      guide.rotation.z = Math.sin(motionTime * 0.32) * 0.12;
    }
    if (!reduce.matches || dirty) renderer.render(scene, camera);
    dirty = false;
    if (!reduce.matches) frame = requestAnimationFrame(animate);
  }

  function renderSoon() {
    dirty = true;
    if (!frame && visible && !document.hidden) frame = requestAnimationFrame(animate);
  }

  const resize = new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = host;
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.position.z = Math.max(9.5, 10.6 / camera.aspect);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    renderSoon();
  });
  resize.observe(host);

  const visibility = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) renderSoon();
  });
  visibility.observe(host);

  function brushPoint(event: PointerEvent) {
    const rect = host.getBoundingClientRect();
    mouse.set((event.clientX - rect.left) * 2 / rect.width - 1, 1 - (event.clientY - rect.top) * 2 / rect.height);
    ray.setFromCamera(mouse, camera);
    const hit = ray.ray.intersectPlane(paper, new THREE.Vector3());
    return hit && stage.worldToLocal(hit);
  }

  function notifyStrokes() {
    onStrokeCount?.(ink.children.length);
  }

  function down(event: PointerEvent) {
    if (event.button !== 0 || gesture) return;
    host.setPointerCapture(event.pointerId);
    gesture = { id: event.pointerId, x: event.clientX, y: event.clientY };
    const current = readSettings();
    if (current.mode !== 'draw') return;
    const point = brushPoint(event);
    if (!point) return;
    const radius = current.size || 0.052;
    gesture.stroke = [point];
    gesture.radius = radius;
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 12, 8),
      new THREE.MeshStandardMaterial({ color: current.color, emissive: current.color, emissiveIntensity: 0.2 }));
    mesh.position.copy(point);
    gesture.mesh = mesh;
    ink.add(mesh);
    if (ink.children.length > 32) {
      const oldest = ink.children[0];
      ink.remove(oldest);
      disposeObject(oldest);
    }
    notifyStrokes();
    renderSoon();
  }

  function move(event: PointerEvent) {
    if (!gesture) {
      if (event.pointerType !== 'mouse' || reduce.matches) return;
      const rect = host.getBoundingClientRect();
      hover.set((event.clientX - rect.left) * 2 / rect.width - 1, (event.clientY - rect.top) * 2 / rect.height - 1);
      renderSoon();
      return;
    }
    if (gesture.id !== event.pointerId) return;
    const { stroke, mesh, radius = 0.052 } = gesture;
    if (stroke && mesh) {
      const point = brushPoint(event);
      if (point && stroke.length < 180 && point.distanceTo(stroke[stroke.length - 1]) > 0.025) {
        stroke.push(point);
        mesh.geometry.dispose();
        const curve = new THREE.CatmullRomCurve3(stroke);
        mesh.position.set(0, 0, 0);
        mesh.geometry = new THREE.TubeGeometry(curve, Math.min(stroke.length * 2, 260), radius, 8, false);
      }
    } else {
      tilt.x += (event.clientX - gesture.x) * 0.008;
      tilt.y = THREE.MathUtils.clamp(tilt.y + (event.clientY - gesture.y) * 0.008, -1.2, 1.2);
    }
    gesture.x = event.clientX;
    gesture.y = event.clientY;
    renderSoon();
  }

  function end(event: PointerEvent) {
    if (gesture?.id === event.pointerId) gesture = null;
    renderSoon();
  }

  function leave() { hover.set(0, 0); renderSoon(); }

  function undoStroke() {
    const latest = ink.children[ink.children.length - 1];
    if (!latest) return;
    ink.remove(latest);
    disposeObject(latest);
    notifyStrokes();
    renderSoon();
  }

  function keydown(event: KeyboardEvent) {
    if (((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') || event.key === 'Backspace') {
      if (ink.children.length > 0) {
        event.preventDefault();
        undoStroke();
      }
      return;
    }
    if (event.key === 'Enter' && readSettings().mode === 'draw') {
      event.preventDefault();
      const current = readSettings();
      const mark = new THREE.Mesh(new THREE.SphereGeometry(Math.max(0.045, (current.size || 0.052) * 1.3), 12, 8),
        new THREE.MeshBasicMaterial({ color: current.color }));
      mark.position.copy(stage.worldToLocal(new THREE.Vector3(0, 0, 2.6)));
      ink.add(mark);
      if (ink.children.length > 32) {
        const oldest = ink.children[0];
        ink.remove(oldest);
        disposeObject(oldest);
      }
      notifyStrokes();
      renderSoon();
      return;
    }
    const deltas: Record<string, [number, number]> = {
      ArrowLeft: [-0.19, 0], ArrowRight: [0.19, 0], ArrowUp: [0, -0.19], ArrowDown: [0, 0.19],
    };
    const delta = deltas[event.key];
    if (!delta) return;
    event.preventDefault();
    tilt.x += delta[0];
    tilt.y = THREE.MathUtils.clamp(tilt.y + delta[1], -1.2, 1.2);
    renderSoon();
  }

  const listeners = { pointerdown: down, pointermove: move, pointerup: end, pointercancel: end,
    lostpointercapture: end, pointerleave: leave, keydown };
  for (const [name, handler] of Object.entries(listeners)) host.addEventListener(name, handler as EventListener);
  document.addEventListener('visibilitychange', renderSoon);
  reduce.addEventListener('change', renderSoon);
  renderSoon();

  return {
    setPortrait(show: boolean) {
      mascot.visible = show;
      ribbons.visible = !show;
      tilt.set(0, 0);
      renderSoon();
    },
    undo() {
      undoStroke();
    },
    reset() {
      gesture = null;
      tilt.set(0, 0);
      hover.set(0, 0);
      motionTime = 0;
      disposeObject(ink);
      ink.clear();
      notifyStrokes();
      renderSoon();
    },
    dispose() {
      cancelAnimationFrame(frame);
      resize.disconnect();
      visibility.disconnect();
      for (const [name, handler] of Object.entries(listeners)) host.removeEventListener(name, handler as EventListener);
      document.removeEventListener('visibilitychange', renderSoon);
      reduce.removeEventListener('change', renderSoon);
      disposeObject(scene);
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
