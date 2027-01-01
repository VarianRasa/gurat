import * as THREE from 'three';

type Model = { object: THREE.Group; pose: (scroll: number, time: number) => void };
type Point = [number, number, number];
const cobalt = 0x446aff;
const lilac = 0xb29aff;
const coral = 0xff705e;
const cream = 0xffd693;
const mint = 0x63e7ce;
const clamp = THREE.MathUtils.clamp;

function material(color: number, roughness = 0.37) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.24 });
}

function curve(points: Point[]) {
  return new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
}

function stroke(points: Point[], color: number, thickness = 0.075) {
  return new THREE.Mesh(new THREE.TubeGeometry(curve(points), 72, thickness, 10, false), material(color));
}

function line(points: Point[], color: number, opacity = 1) {
  const space = points.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  return new THREE.Line(new THREE.BufferGeometry().setFromPoints(space),
    new THREE.LineBasicMaterial({ color, opacity, transparent: opacity < 1 }));
}

function orb(radius: number, color: number) {
  return new THREE.Mesh(new THREE.SphereGeometry(radius, 28, 16), material(color));
}

function panel(width: number, height: number, depth: number, color: number) {
  const x = width / 2;
  const y = height / 2;
  const r = Math.min(x, y, 0.24);
  const shape = new THREE.Shape();
  shape.moveTo(-x + r, -y);
  shape.lineTo(x - r, -y); shape.quadraticCurveTo(x, -y, x, -y + r);
  shape.lineTo(x, y - r); shape.quadraticCurveTo(x, y, x - r, y);
  shape.lineTo(-x + r, y); shape.quadraticCurveTo(-x, y, -x, y - r);
  shape.lineTo(-x, -y + r); shape.quadraticCurveTo(-x, -y, -x + r, -y);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth, steps: 1, bevelEnabled: true, bevelThickness: 0.038, bevelSize: 0.04, bevelSegments: 3,
  });
  geometry.translate(0, 0, -depth / 2);
  return new THREE.Mesh(geometry, material(color));
}

function makeSpace(): Model {
  const object = new THREE.Group();
  const box = new THREE.BoxGeometry(3.15, 3.15, 3.15);
  object.add(new THREE.LineSegments(new THREE.EdgesGeometry(box),
    new THREE.LineBasicMaterial({ color: 0x819bff, transparent: true, opacity: 0.55 })));
  box.dispose();

  const grid = new THREE.GridHelper(3.15, 10, 0x7399ee, 0x4063ac);
  grid.position.y = -1.57;
  object.add(grid);
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(3.15, 3.15),
    new THREE.MeshBasicMaterial({ color: 0x5175ff, opacity: 0.14, transparent: true,
      side: THREE.DoubleSide, depthWrite: false }));
  sheet.rotation.x = -Math.PI / 2;
  const square: Point[] = [[-1.57, -1.57, 0], [1.57, -1.57, 0], [1.57, 1.57, 0], [-1.57, 1.57, 0], [-1.57, -1.57, 0]];
  sheet.add(line(square, 0x708cff, 0.66));
  object.add(sheet);

  const path = curve([[-1.5, -0.55, 0.8], [-0.72, 1.1, 0.91], [0.48, 0.45, 0.18],
    [0.24, -0.7, -0.73], [-0.65, -0.12, -1.05], [0.54, 1.12, -0.29], [1.48, 0.52, 0.77]]);
  const mark = new THREE.Mesh(new THREE.TubeGeometry(path, 110, 0.105, 14, false), material(cobalt, 0.29));
  const cursor = orb(0.135, cream);
  const projection = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
    new THREE.LineBasicMaterial({ color: coral, transparent: true, opacity: 0.73 }));
  object.add(mark, cursor, projection);
  for (const [axis, color] of [[0, coral], [1, mint], [2, 0x7ca0ff]]) {
    const from: Point = [-1.57, -1.57, 1.57];
    const to: Point = [...from];
    to[axis] += axis === 2 ? -3.7 : 3.7;
    object.add(line([from, to], color));
  }

  return { object, pose(scroll, time) {
    sheet.position.y = scroll * 1.05 - 0.3;
    const point = path.getPointAt(clamp(0.5 + scroll * 0.74 + Math.sin(time * 0.7) * 0.075, 0, 1));
    cursor.position.copy(point);
    const position = projection.geometry.attributes.position;
    position.setXYZ(0, point.x, point.y, point.z);
    position.setXYZ(1, point.x, sheet.position.y, point.z);
    position.needsUpdate = true;
    projection.frustumCulled = false;
  } };
}

function ribbon(points: Point[], color: number, width: number) {
  const path = curve(points);
  const segments = 92;
  const sides = 22;
  const geometry = new THREE.TubeGeometry(path, segments, 1, sides, false);
  const position = geometry.attributes.position;
  const tint = new THREE.Color(color);
  const tints = [];
  const crossSection = new THREE.Vector3();
  for (let step = 0; step <= segments; step++) {
    const t = step / segments;
    const center = path.getPointAt(t);
    const taper = 0.053 + 0.947 * Math.pow(Math.sin(Math.PI * t), 0.48);
    const twist = t * 2.2 - 0.8;
    const normal = geometry.normals[step];
    const binormal = geometry.binormals[step];
    for (let side = 0; side <= sides; side++) {
      const angle = side / sides * Math.PI * 2;
      const broad = Math.cos(angle) * width * taper;
      const thin = Math.sin(angle) * width * 0.24 * taper;
      crossSection.copy(center)
        .addScaledVector(normal, broad * Math.cos(twist) - thin * Math.sin(twist))
        .addScaledVector(binormal, broad * Math.sin(twist) + thin * Math.cos(twist));
      position.setXYZ(step * (sides + 1) + side, crossSection.x, crossSection.y, crossSection.z);
      const striation = 0.86 + 0.17 * Math.cos(angle * 8) + 0.12 * Math.sin(t * 22 + angle * 3);
      tints.push(tint.r * striation, tint.g * striation, tint.b * striation);
    }
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(tints, 3));
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    vertexColors: true, side: THREE.DoubleSide, metalness: 0.17, roughness: 0.31,
  }));
}

function makeBrush(): Model {
  const object = new THREE.Group();
  const strokes = [
    ribbon([[-2.2, -0.25, 0.5], [-1.47, 0.95, 0.16], [-0.15, 0.75, -0.65], [0.82, -0.38, 0.33], [1.34, -0.18, 0.94], [2.15, 1.36, -0.25]], coral, 0.49),
    ribbon([[-1.96, -1.28, -0.23], [-0.85, -0.84, 0.83], [0.03, 0.5, 0.61], [0.52, 1.42, -0.39], [1.6, 0.78, -0.6], [2.0, 0.04, 0.35]], cobalt, 0.37),
    ribbon([[-1.68, 1.04, -0.55], [-1.34, 0.39, 0.94], [-0.6, -0.88, 0.51], [0.2, -0.86, -0.3], [1.7, -1.03, -0.52]], lilac, 0.26),
  ];
  object.add(...strokes);
  const chips = [coral, cobalt, lilac, cream].map((color, i) => {
    const chip = orb(0.12 + i * 0.019, color);
    chip.position.set((i - 1.5) * 0.42, -1.44, 0.5);
    object.add(chip);
    return chip;
  });
  return { object, pose(scroll, time) {
    strokes.forEach((item, index) => {
      item.position.y = scroll * (index - 1) * 0.98;
      item.rotation.y = (index - 1) * scroll * 0.62;
    });
    chips.forEach((chip, index) => { chip.position.z = 0.6 + Math.sin(time * 1.5 + index) * 0.13 + scroll * index * 0.17; });
  } };
}

function makeLayers(): Model {
  const object = new THREE.Group();
  const panels = [0x333975, 0x6e5cd1, 0x3c58b7, 0xc9b8ff].map((color, i) => {
    const layer = new THREE.Group();
    layer.add(panel(3.15, 2.05, 0.12, color));
    layer.add(line([[-1.28, 0.65, 0.12], [1.28, 0.65, 0.12]], i === 3 ? 0x604ac0 : 0xb6bcff, 0.8));
    layer.add(stroke([[-1.15, -0.53, 0.12], [-0.57, 0.38, 0.12], [-0.05, -0.15, 0.12], [0.4, 0.37, 0.12],
      [1.12, -0.55, 0.12]], [lilac, mint, cream, 0x4137a7][i], i === 3 ? 0.064 : 0.043));
    object.add(layer);
    return layer;
  });
  return { object, pose(scroll, time) {
    const separation = 0.63 + (scroll + 0.5) * 0.42;
    panels.forEach((layer, i) => {
      const offset = i - 1.5;
      layer.position.set(-offset * (separation * 0.27), offset * separation * 0.70, offset * separation);
      layer.rotation.y = offset * scroll * 0.32;
      layer.rotation.z = offset * (0.12 + scroll * 0.12) + Math.sin(time * 0.84 + i) * 0.035;
    });
  } };
}

function makeGallery(): Model {
  const object = new THREE.Group();
  const knots = [[2, 3], [3, 2], [2, 5]];
  const frames = [0x4c44a5, 0x23665e, 0x9a4e58].map((color, index) => {
    const frame = new THREE.Group();
    frame.add(panel(1.98, 2.52, 0.22, color));
    const inset = panel(1.73, 1.69, 0.07, 0x141f39);
    inset.position.set(0, 0.19, 0.16);
    frame.add(inset);
    const [p, q] = knots[index];
    const artwork = new THREE.Mesh(new THREE.TorusKnotGeometry(0.42, 0.12, 84, 12, p, q),
      material([lilac, mint, coral][index], 0.29));
    artwork.position.set(0, 0.18, 0.52);
    frame.add(artwork);
    frame.add(line([[-0.76, -0.84, 0.16], [0.24, -0.84, 0.16]], 0xfff6e6, 0.82));
    frame.add(line([[-0.76, -1.03, 0.16], [-0.19, -1.03, 0.16]], 0xfff6e6, 0.38));
    object.add(frame);
    return { frame, artwork };
  });
  return { object, pose(scroll, time) {
    frames.forEach(({ frame, artwork }, i) => {
      const offset = i - 1;
      const spread = 1.47 + (scroll + 0.5) * 0.30;
      frame.position.set(offset * spread, offset * scroll * 0.62 + Math.sin(time * 0.85 + i) * 0.13,
        0.53 - Math.abs(offset) * 0.74);
      frame.rotation.y = offset * (-0.42 + scroll * 0.31);
      frame.rotation.z = offset * -0.13;
      artwork.rotation.set(time * 0.45 + scroll * 2, time * 0.57 + i, 0.45);
    });
  } };
}

function makePass(): Model {
  const object = new THREE.Group();
  const free = new THREE.Group();
  free.add(panel(2.2, 2.76, 0.22, cobalt));
  const orbit = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.14, 16, 70), material(lilac));
  orbit.rotation.set(0.4, 0.6, -0.4);
  orbit.position.set(0, 0.21, 0.49);
  const dot = orb(0.26, cream);
  dot.position.set(0, 0.21, 0.43);
  free.add(orbit, dot);
  free.add(line([[-0.72, -0.98, 0.17], [0.45, -0.98, 0.17]], 0xadc4ff, 0.85));

  const pass = new THREE.Group();
  pass.add(panel(2.19, 2.76, 0.23, 0xcc8144));
  const badge = orb(0.73, cream);
  badge.scale.z = 0.42;
  badge.position.set(0, 0.21, 0.36);
  pass.add(badge);
  pass.add(stroke([[-0.31, 0.19, 0.68], [-0.09, -0.07, 0.69], [0.37, 0.49, 0.66]], 0x7a421f, 0.073));
  pass.add(line([[-0.72, -0.98, 0.17], [0.55, -0.98, 0.17]], 0xffdcaa, 0.89));
  object.add(free, pass);
  return { object, pose(scroll, time) {
    free.position.set(-1.08 - scroll * 0.58, scroll * 0.47 - 0.15, 0.18);
    pass.position.set(1.08 + scroll * 0.58, -scroll * 0.47 + 0.15, -0.18);
    free.rotation.set(-0.19, -0.29 - scroll * 0.46, -0.22);
    pass.rotation.set(0.13, 0.39 + scroll * 0.40, 0.21);
    orbit.rotation.y = 0.6 + time * 0.66 + scroll * 2;
  } };
}

export function mountTour(host: HTMLDivElement, readProgress: () => number, onReady: (ready: boolean) => void) {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.55));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.47;
  renderer.domElement.setAttribute('aria-hidden', 'true');
  host.append(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 60);

  scene.add(new THREE.HemisphereLight(0xe8f1ff, 0x354873, 2.25));
  for (const [color, power, x, y, z] of [[0xffe2d0, 3.4, 3, 5, 6], [0x819cff, 4, -4, 2, -5]]) {
    const light = new THREE.DirectionalLight(color, power);
    light.position.set(x, y, z);
    scene.add(light);
  }

  const models = [makeSpace(), makeBrush(), makeLayers(), makeGallery(), makePass()];
  models.forEach(({ object }) => scene.add(object));
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let frame = 0;
  let previous = 0;
  let time = 0;
  let progress = readProgress();
  let visible = false;
  let lost = false;
  let pointer = { x: 0, y: 0 };
  let rotation = { x: 0, y: 0 };
  let tilt = { x: 0, y: 0 };
  let drag: { id: number; x: number } | undefined;

  function requestFrame() {
    if (!frame && visible && !lost && !document.hidden) frame = requestAnimationFrame(draw);
  }

  function draw(now: number) {
    frame = 0;
    if (!visible || lost || document.hidden) return;
    const dt = Math.min((now - previous) / 1000, 0.05);
    previous = now;
    const still = reduce.matches;
    const ease = 1 - Math.exp(-11 * dt);
    const target = readProgress();
    progress = still ? Math.round(target) : THREE.MathUtils.lerp(progress, target, ease);
    if (!still && time < 4) time += dt;
    tilt.x = THREE.MathUtils.lerp(tilt.x, rotation.x + pointer.y * 0.23, still ? 1 : ease);
    tilt.y = THREE.MathUtils.lerp(tilt.y, rotation.y + pointer.x * 0.32, still ? 1 : ease);

    models.forEach(({ object, pose }, index) => {
      const delta = progress - index;
      const distance = Math.abs(delta);
      object.visible = distance < 0.94;
      if (!object.visible) return;
      const scroll = clamp(delta, -0.6, 0.6);
      const atEnd = (index === 0 && delta < 0) || (index === models.length - 1 && delta > 0);
      const exit = atEnd ? 0 : THREE.MathUtils.smoothstep(distance, 0.12, 0.94);
      pose(scroll, time);
      object.scale.setScalar(1 - exit * 0.88);
      object.position.set(-delta * 3.56 * exit, Math.sin(time * 0.91 + index) * 0.085 - exit * 0.47, -exit * 2.3);
      object.rotation.set(0.17 + tilt.x + delta * 0.45,
        (index === 0 ? -0.52 : -0.23) + tilt.y + delta * 1.13 + Math.sin(time * 0.5) * 0.15,
        delta * 0.30 - 0.14);
    });
    renderer.render(scene, camera);
    if (!still) requestFrame();
  }

  function resize() {
    const width = host.clientWidth;
    const height = host.clientHeight;
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.position.set(0, 0.15, Math.max(9, 9.3 / camera.aspect));
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    requestFrame();
  }
  const sizing = new ResizeObserver(resize);
  sizing.observe(host);
  resize();

  const visibility = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) {
      progress = readProgress();
      requestFrame();
    }
  });
  visibility.observe(host);

  function move(event: PointerEvent) {
    if (event.pointerId === drag?.id) {
      rotation.y = clamp(rotation.y + (event.clientX - drag.x) * 0.013, -1.4, 1.4);
      drag.x = event.clientX;
    } else if (event.pointerType === 'mouse' && !reduce.matches) {
      const box = host.getBoundingClientRect();
      pointer = { x: 2 * (event.clientX - box.left) / box.width - 1, y: 2 * (event.clientY - box.top) / box.height - 1 };
    }
    requestFrame();
  }
  function down(event: PointerEvent) {
    if (event.button === 0 && !drag) {
      drag = { id: event.pointerId, x: event.clientX };
      host.setPointerCapture(event.pointerId);
    }
  }
  function end(event: PointerEvent) { if (drag?.id === event.pointerId) drag = undefined; }
  function leave() { pointer = { x: 0, y: 0 }; requestFrame(); }
  function key(event: KeyboardEvent) {
    const deltas: Record<string, [number, number]> = {
      ArrowLeft: [0, -0.20], ArrowRight: [0, 0.20], ArrowUp: [-0.18, 0], ArrowDown: [0.18, 0],
    };
    const delta = deltas[event.key];
    if (!delta) return;
    event.preventDefault();
    rotation.x = clamp(rotation.x + delta[0], -0.75, 0.75);
    rotation.y = clamp(rotation.y + delta[1], -1.4, 1.4);
    requestFrame();
  }
  function contextLost(event: Event) { event.preventDefault(); lost = true; onReady(false); }
  function contextRestored() { lost = false; onReady(true); requestFrame(); }
  function scheduleScroll() { if (reduce.matches) requestFrame(); }
  function motionChange() { pointer = { x: 0, y: 0 }; requestFrame(); }

  const listeners = { pointermove: move, pointerdown: down, pointerup: end, pointercancel: end,
    lostpointercapture: end, pointerleave: leave, keydown: key, webglcontextlost: contextLost, webglcontextrestored: contextRestored };
  for (const [name, callback] of Object.entries(listeners)) host.addEventListener(name, callback as EventListener, true);
  window.addEventListener('scroll', scheduleScroll, { passive: true });
  document.addEventListener('visibilitychange', requestFrame);
  reduce.addEventListener('change', motionChange);
  onReady(true);

  return {
    dispose() {
      cancelAnimationFrame(frame);
      visibility.disconnect();
      sizing.disconnect();
      for (const [name, callback] of Object.entries(listeners)) host.removeEventListener(name, callback as EventListener, true);
      window.removeEventListener('scroll', scheduleScroll);
      document.removeEventListener('visibilitychange', requestFrame);
      reduce.removeEventListener('change', motionChange);
      scene.traverse((item) => {
        if (item instanceof THREE.Mesh || item instanceof THREE.Line) {
          item.geometry.dispose();
          const list = Array.isArray(item.material) ? item.material : [item.material];
          list.forEach((surface: THREE.Material) => surface.dispose());
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
