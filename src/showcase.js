import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/*
 * The three Vistara buildings, each with its own design.
 *
 * makeBuilding() builds one of them (floors, facade, roof, crane). It is used twice:
 *   - createBuildingModel(): "Our buildings" cards, the building as an architect's scale model on
 *     a turntable. Floors not built yet stand as an outline.
 *   - the hero scene's photo mode (?model=...), so the stills in public/renders show the same
 *     designs in the street, under the real sky.
 * Progress p (0..1) is how many of its floors are built. A building under way has a bare concrete
 * frame on its top floors and a tower crane; a finished one has its roof and lit windows.
 */

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const smooth = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// One design per building. `shape` sets the massing; colours are the facade palette.
const LOOKS = {
  // Riverside: brick fins, white render, a set-back penthouse with a roof terrace.
  penthouse: { wall: '#f2efe8', fin: '#8a4632', glass: '#2b3f4c', frame: '#d9d4c8' },
  // Hillcrest: a slim tower, charcoal fins, white balcony bands and a fin crown.
  tower: { wall: '#eef0ef', fin: '#22272c', glass: '#26445a', frame: '#d2d0c9' },
  // Orchard Lane: low and wide, timber-toned fins, terraces stepping back towards the garden.
  terraced: { wall: '#f1eee6', fin: '#9b7450', glass: '#2f4642', frame: '#dcd6c8' },
};
const GHOST = { done: '#e8e4da', building: '#f2a900', planned: '#6cb8ff' };

export const MODEL_FH = 1; // floor to floor, in model units
const BAY = 1.5;
const DEPTH = 6.4;

function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/*
 * One building, standing on y = 0, front facing +z. `ghosts` draws the outline of floors not
 * built yet (the scale model); photos leave it off.
 */
export function makeBuilding({ floors: F, bays, shape = 'tower', state = 'done', seed = 1, ghosts = true }) {
  const rand = mulberry32(seed * 977);
  const look = LOOKS[shape] ?? LOOKS.tower;
  const FH = MODEL_FH;
  const W = bays * BAY;
  const D = DEPTH;
  const H = F * FH;
  const group = new THREE.Group();

  // Footprint of each floor: [width, depth, z offset of its centre]
  function footprint(i) {
    if (shape === 'penthouse' && i === F - 1) return [W - 2 * BAY, D - 1.6, -0.8];
    if (shape === 'terraced' && i >= 2) {
      const back = Math.min(D - 2.4, (i - 1) * 0.9);
      return [W, D - back, -back / 2];
    }
    return [W, D, 0];
  }

  /* ---------- Materials ---------- */
  const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, ...o });
  const M = {
    slab: std('#ecebe6', { roughness: 0.85 }),
    frame: std(look.frame, { roughness: 0.9 }),
    wall: std(look.wall, { roughness: 0.8 }),
    fin: std(look.fin, { roughness: 0.55, metalness: 0.1 }),
    glass: std(look.glass, { roughness: 0.08, metalness: 0.7 }),
    lit: std('#3a3226', { roughness: 0.2, metalness: 0.3, emissive: '#ffbf6e', emissiveIntensity: 0 }),
    rail: new THREE.MeshPhysicalMaterial({ color: '#cfe0e6', roughness: 0.05, transparent: true, opacity: 0.38, metalness: 0.1 }),
    crane: std('#f2a900', { roughness: 0.5 }),
    leaf: std('#4f7a4f', { roughness: 0.95, flatShading: true }),
  };
  const ghostColor = new THREE.Color(GHOST[state] ?? GHOST.done);
  const ghostLine = new THREE.LineBasicMaterial({ color: ghostColor, transparent: true, opacity: 0.75 });
  const ghostFill = new THREE.MeshBasicMaterial({ color: ghostColor, transparent: true, opacity: 0.05, depthWrite: false });

  /* ---------- Boxes merged per material ---------- */
  function boxes() {
    const parts = new Map();
    return {
      add(mat, w, h, d, x, y, z) {
        const g = new THREE.BoxGeometry(w, h, d);
        g.translate(x, y + h / 2, z);
        if (!parts.has(mat)) parts.set(mat, []);
        parts.get(mat).push(g);
      },
      build() {
        const out = new THREE.Group();
        parts.forEach((geos, mat) => {
          const mesh = new THREE.Mesh(mergeGeometries(geos), mat);
          mesh.castShadow = mat !== M.rail;
          mesh.receiveShadow = true;
          out.add(mesh);
          geos.forEach((g) => g.dispose());
        });
        return out;
      },
    };
  }

  /* ---------- Floors ---------- */
  const floorObjs = [];
  for (let i = 0; i < F; i++) {
    const [w, d, z] = footprint(i);
    const root = new THREE.Group(); // slab and frame: drops into place as it is built
    const fb = boxes();
    fb.add(M.slab, w + 0.3, 0.14, d + 0.3, 0, 0, z);
    const nx = Math.round(w / BAY);
    const nz = Math.max(2, Math.round(d / 2.2));
    for (let b = 0; b <= nx; b++) {
      const x = -w / 2 + (b * w) / nx;
      fb.add(M.frame, 0.16, FH - 0.14, 0.16, x, 0.14, z + d / 2 - 0.12);
      fb.add(M.frame, 0.16, FH - 0.14, 0.16, x, 0.14, z - d / 2 + 0.12);
    }
    fb.add(M.frame, 1.4, FH - 0.14, 1.6, 0, 0.14, z); // stair and lift core
    root.add(fb.build());

    // Facade skin: grows up the floor once the frame above it is in.
    const sb = boxes();
    const hh = FH - 0.14;
    sb.add(M.wall, w - 0.5, hh, d - 0.7, 0, 0.14, z);
    const pane = (mat, pw, x, zz, along) =>
      along ? sb.add(mat, pw, hh - 0.22, 0.06, x, 0.25, zz) : sb.add(mat, 0.06, hh - 0.22, pw, x, 0.25, zz);
    for (let b = 0; b < nx; b++) {
      const x = -w / 2 + ((b + 0.5) * w) / nx;
      pane(rand() < 0.42 ? M.lit : M.glass, w / nx - 0.32, x, z + d / 2 - 0.33, true);
      pane(rand() < 0.42 ? M.lit : M.glass, w / nx - 0.32, x, z - d / 2 + 0.33, true);
    }
    for (let b = 0; b < nz; b++) {
      const zz = z - d / 2 + ((b + 0.5) * d) / nz;
      if (b === nz - 1 && shape === 'tower') {
        sb.add(M.glass, 0.06, hh, d / nz - 0.1, w / 2 - 0.23, 0.14, zz); // glass corner
      } else {
        pane(rand() < 0.42 ? M.lit : M.glass, d / nz - 0.5, w / 2 - 0.23, zz, false);
      }
      pane(rand() < 0.42 ? M.lit : M.glass, d / nz - 0.5, -w / 2 + 0.23, zz, false);
    }
    // Fins on the long faces
    for (let b = 0; b <= nx; b++) {
      const x = -w / 2 + (b * w) / nx;
      sb.add(M.fin, 0.16, hh, 0.55, x, 0.14, z + d / 2 + 0.05);
      sb.add(M.fin, 0.16, hh, 0.4, x, 0.14, z - d / 2 - 0.02);
    }
    // Balcony glass along the front (and a white band on the tower)
    sb.add(M.rail, w + 0.1, 0.42, 0.04, 0, 0.14, z + d / 2 + 0.3);
    if (shape === 'tower') sb.add(M.slab, w + 0.5, 0.08, 0.5, 0, 0.06, z + d / 2 + 0.1);
    const skin = sb.build();

    const holder = new THREE.Group();
    holder.position.y = i * FH;
    holder.add(root, skin);
    group.add(holder);

    // Outline of the finished floor, shown until the floor is built.
    let ghost = null;
    if (ghosts) {
      const ghostGeo = new THREE.BoxGeometry(w, FH, d);
      ghostGeo.translate(0, FH / 2, z);
      ghost = new THREE.Group();
      ghost.add(new THREE.LineSegments(new THREE.EdgesGeometry(ghostGeo), ghostLine));
      ghost.add(new THREE.Mesh(ghostGeo, ghostFill));
      ghost.position.y = i * FH;
      group.add(ghost);
    }
    floorObjs.push({ root, skin, ghost });
  }

  /* ---------- Roof ---------- */
  const rb = boxes();
  {
    const [w, d, z] = footprint(F - 1);
    rb.add(M.slab, w + 0.3, 0.14, d + 0.3, 0, 0, z);
    rb.add(M.wall, w + 0.3, 0.35, 0.1, 0, 0.14, z + d / 2 + 0.1);
    rb.add(M.wall, w + 0.3, 0.35, 0.1, 0, 0.14, z - d / 2 - 0.1);
    rb.add(M.wall, 0.1, 0.35, d + 0.3, w / 2 + 0.1, 0.14, z);
    rb.add(M.wall, 0.1, 0.35, d + 0.3, -w / 2 - 0.1, 0.14, z);
    rb.add(M.frame, 1.6, 0.8, 1.8, -w / 4, 0.14, z - 0.3); // plant room
    if (shape === 'tower') {
      const nx = Math.round(w / BAY);
      for (let b = 0; b <= nx; b++) rb.add(M.fin, 0.16, 1.1, 0.55, -w / 2 + (b * w) / nx, 0.14, z + d / 2 + 0.05);
    }
  }
  const roof = rb.build();
  roof.position.y = H;
  group.add(roof);

  // Terrace planters on set-back floors (penthouse and terraced shapes)
  const planters = new THREE.Group();
  for (let i = 1; i < F; i++) {
    const [, dPrev, zPrev] = footprint(i - 1);
    const [, d, z] = footprint(i);
    const gap = zPrev + dPrev / 2 - (z + d / 2);
    if (gap < 0.6) continue;
    const box = new THREE.Mesh(new THREE.BoxGeometry(W - 0.6, 0.25, 0.4), M.leaf);
    box.position.set(0, i * FH + 0.27, z + d / 2 + gap - 0.35);
    box.castShadow = true;
    planters.add(box);
  }
  group.add(planters);

  /* ---------- Tower crane (while it is being built) ---------- */
  const crane = new THREE.Group();
  const mast = new THREE.Mesh(new THREE.BoxGeometry(0.32, 1, 0.32), M.crane);
  mast.geometry.translate(0, 0.5, 0);
  mast.castShadow = true;
  const jibs = new THREE.Group();
  const jib = new THREE.Mesh(new THREE.BoxGeometry(W * 0.9, 0.22, 0.24), M.crane);
  jib.position.x = -W * 0.45 + 0.6;
  const counter = new THREE.Mesh(new THREE.BoxGeometry(2, 0.22, 0.24), M.crane);
  counter.position.x = 1.1;
  const weight = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.5, 0.5), M.frame);
  weight.position.set(1.8, -0.3, 0);
  const cab = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), M.wall);
  cab.position.set(0, -0.25, 0.3);
  const hook = new THREE.Mesh(new THREE.BoxGeometry(0.02, 1.6, 0.02), M.frame);
  hook.position.set(-W * 0.5, -0.8, 0);
  [jib, counter, weight, cab].forEach((m) => (m.castShadow = true));
  jibs.add(jib, counter, weight, cab, hook);
  crane.add(mast, jibs);
  crane.position.set(W / 2 + 1.1, 0, -D / 2 - 0.5);
  group.add(crane);

  /*
   * p: share of floors built. glow: lit windows, 0..1 (defaults to "on once finished").
   * still: no crane swing (photos).
   */
  function update(p, time, { glow, still = false } = {}) {
    const built = p * F;
    const finish = smooth(0.9, 1, p); // roof and lights come with the last floors
    const skinFloors = built - 2 + 2 * smooth(0.86, 1, p); // facade runs two floors behind the frame
    floorObjs.forEach(({ root, skin, ghost }, i) => {
      const k = clamp01(built - i);
      root.visible = k > 0.001;
      root.position.y = (1 - easeOut(k)) * 1.6;
      root.scale.setScalar(lerp(0.96, 1, k));
      const s = clamp01(skinFloors - i);
      skin.visible = s > 0.001;
      skin.scale.y = Math.max(0.001, easeOut(s));
      if (ghost) ghost.visible = k < 0.999;
    });
    ghostLine.opacity = 0.75 * (1 - finish * 0.6);
    roof.visible = finish > 0.001;
    roof.scale.setScalar(Math.max(0.001, easeOut(finish)));
    planters.visible = finish > 0.3;
    M.lit.emissiveIntensity = (glow ?? finish) * 1.6;

    const craneK = smooth(0.0, 0.06, p) * (1 - smooth(0.9, 0.97, p));
    crane.visible = craneK > 0.01;
    crane.scale.setScalar(Math.max(0.01, craneK));
    const mastH = Math.max(3, built * FH + 2.2);
    mast.scale.y = mastH;
    jibs.position.y = mastH;
    jibs.rotation.y = still ? 0.6 : 0.6 + Math.sin(time * 0.25) * 0.7;
    return finish;
  }

  function dispose() {
    group.traverse((o) => o.geometry?.dispose());
    Object.values(M).forEach((m) => m.dispose());
    ghostLine.dispose();
    ghostFill.dispose();
  }

  return { group, update, dispose, width: W, depth: D, height: H, leaf: M.leaf };
}

/* ---------- The scale model on a turntable ("Our buildings" cards) ---------- */
export function createBuildingModel(canvas, { floors: F, bays, shape = 'tower', state = 'done', seed = 1 }, { reducedMotion = false } = {}) {
  const rand = mulberry32(seed * 131);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const envTex = pmrem.fromScene(room, 0.04).texture;
  scene.environment = envTex;
  scene.environmentIntensity = 0.45;
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 300);

  const building = makeBuilding({ floors: F, bays, shape, state, seed });
  const W = building.width;
  const D = building.depth;
  const H = building.height;
  const R = Math.hypot(W, D) / 2 + 2.8; // turntable radius

  const model = new THREE.Group();
  scene.add(model);
  model.add(building.group);

  /* ---------- Turntable ---------- */
  const plinthMat = new THREE.MeshStandardMaterial({ color: '#1b252c', roughness: 0.45, metalness: 0.35 });
  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(R, R + 0.18, 0.55, 96), plinthMat);
  plinth.position.y = -0.275;
  plinth.receiveShadow = true;
  model.add(plinth);

  // Site plate: the plot drawn on the top of the turntable.
  const S = 1024;
  const site = document.createElement('canvas');
  site.width = site.height = S;
  const g = site.getContext('2d');
  const px = (x) => ((x + R) / (2 * R)) * S;
  const planned = state === 'planned';
  g.fillStyle = planned ? '#18344d' : '#cfcbc0';
  g.fillRect(0, 0, S, S);
  if (planned) {
    g.strokeStyle = 'rgba(108,184,255,0.18)';
    g.lineWidth = 1;
    for (let k = 0; k <= S; k += S / 40) {
      g.beginPath();
      g.moveTo(k, 0);
      g.lineTo(k, S);
      g.moveTo(0, k);
      g.lineTo(S, k);
      g.stroke();
    }
  } else {
    // Lawn with soft patches, and a paved forecourt in front of the entrance.
    g.fillStyle = state === 'done' ? '#7f9a6a' : '#a89276';
    g.beginPath();
    g.arc(S / 2, S / 2, S / 2, 0, Math.PI * 2);
    g.fill();
    for (let k = 0; k < 220; k++) {
      const r = 10 + rand() * 50;
      const x = rand() * S;
      const y = rand() * S;
      g.fillStyle = `rgba(${rand() < 0.5 ? '255,255,255' : '0,0,0'},0.05)`;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = '#d8d3c6';
    g.fillRect(px(-W / 2 - 0.6), px(-D / 2 - 0.6), px(W / 2 + 0.6) - px(-W / 2 - 0.6), px(D / 2 + 2.2) - px(-D / 2 - 0.6));
    g.fillRect(px(-0.9), px(D / 2), px(0.9) - px(-0.9), S);
  }
  // Footprint outline
  g.strokeStyle = planned ? '#6cb8ff' : 'rgba(23,35,43,0.35)';
  g.lineWidth = planned ? 3 : 2;
  g.setLineDash(planned ? [14, 10] : []);
  g.strokeRect(px(-W / 2), px(-D / 2), px(W / 2) - px(-W / 2), px(D / 2) - px(-D / 2));
  g.setLineDash([]);
  const siteTex = new THREE.CanvasTexture(site);
  siteTex.colorSpace = THREE.SRGBColorSpace;
  siteTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const topMat = new THREE.MeshStandardMaterial({ map: siteTex, roughness: 0.95 });
  const top = new THREE.Mesh(new THREE.CircleGeometry(R - 0.06, 96), topMat);
  top.rotation.x = -Math.PI / 2;
  top.position.y = 0.002;
  top.receiveShadow = true;
  model.add(top);

  const ringMat = new THREE.MeshBasicMaterial({ color: planned ? '#6cb8ff' : '#f2a900' });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(R + 0.1, 0.03, 8, 160), ringMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = -0.04;
  model.add(ring);

  /* ---------- Trees on the plot ---------- */
  const trees = [];
  const trunkMat = new THREE.MeshStandardMaterial({ color: '#5b4636', roughness: 0.75 });
  const treeGeo = new THREE.IcosahedronGeometry(0.55, 0);
  const trunkGeo = new THREE.CylinderGeometry(0.05, 0.07, 0.6, 6);
  for (let k = 0; k < 14; k++) {
    const a = (k / 14) * Math.PI * 2 + rand() * 0.3;
    const r = R - 1.1 - rand() * 0.6;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (Math.abs(x) < 1.2 && z > 0) continue; // keep the entrance path clear
    const t = new THREE.Group();
    const trunk = new THREE.Mesh(trunkGeo, trunkMat);
    trunk.position.y = 0.3;
    const crown = new THREE.Mesh(treeGeo, building.leaf);
    crown.position.y = 0.85;
    crown.scale.set(1, 1.15, 1);
    crown.rotation.y = rand() * 3;
    trunk.castShadow = crown.castShadow = true;
    t.add(trunk, crown);
    t.position.set(x, 0, z);
    t.userData.s = 0.75 + rand() * 0.5;
    t.userData.d = rand() * 0.04;
    model.add(t);
    trees.push(t);
  }

  /* ---------- Light ---------- */
  scene.add(new THREE.HemisphereLight('#dfe7ef', '#20262b', 0.55));
  const key = new THREE.DirectionalLight('#fff1dc', 2.4);
  key.position.set(R * 0.9, H + 10, R * 1.2);
  key.castShadow = true;
  const ext = Math.max(R, H) + 2;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -ext, right: ext, top: ext, bottom: -ext, near: 1, far: (H + R) * 4 });
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.03;
  scene.add(key);
  const rim = new THREE.DirectionalLight('#86a8ff', 1.3);
  rim.position.set(-R, H * 0.6, -R);
  scene.add(rim);

  /* ---------- Camera and turning ---------- */
  let fit = 30;
  function resize() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    const vHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const hHalf = vHalf * camera.aspect;
    // Room for the whole model, plus the control bar along the bottom of the frame.
    const radius = Math.max(R * 1.35, (H + 2) * 0.95);
    fit = radius / Math.min(vHalf, hHalf);
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();

  let spin = 0;
  let dragAz = 0;
  let dragEl = 0;
  let az = 0;
  let el = 0;
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  const onDown = (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  };
  const onMove = (e) => {
    if (!dragging) return;
    dragAz += (e.clientX - lastX) * 0.45;
    // Vertical drags scroll the page on touch screens, so only a mouse tilts the view.
    if (e.pointerType === 'mouse') dragEl = THREE.MathUtils.clamp(dragEl + (e.clientY - lastY) * 0.25, -14, 34);
    lastX = e.clientX;
    lastY = e.clientY;
  };
  const onUp = () => (dragging = false);
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);

  /* ---------- Update ---------- */
  let progress = 0;
  function update(time, dt) {
    const finish = building.update(progress, time, { still: reducedMotion });
    trees.forEach((t) => {
      const k = easeOut(clamp01((finish - t.userData.d) * 1.2));
      t.visible = k > 0.01;
      t.scale.setScalar(Math.max(0.01, k * t.userData.s));
    });

    // Turntable: fly in from high and far, then turn slowly; dragging turns it by hand.
    const intro = reducedMotion ? 1 : easeInOut(clamp01(time / 2.6));
    if (!reducedMotion && !dragging) spin += dt * 7;
    az += (spin + dragAz - az) * Math.min(1, dt * 6);
    el += (dragEl - el) * Math.min(1, dt * 6);
    model.rotation.y = THREE.MathUtils.degToRad(az - 30 + (1 - intro) * 70);
    const elev = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(lerp(48, 18, intro) + el, 4, 60));
    const d = fit * lerp(1.5, 1, intro);
    const ty = H * 0.36 - 1.2; // aim a little low so the model sits above the control bar
    camera.position.set(0, ty + Math.sin(elev) * d, Math.cos(elev) * d);
    camera.lookAt(0, ty, 0);
  }

  let active = true;
  let raf = 0;
  let elapsed = 0;
  const clock = new THREE.Clock();
  function frame() {
    raf = requestAnimationFrame(frame);
    if (!active || document.hidden) {
      clock.getDelta();
      return;
    }
    // Real time drives the fly-in, so it takes the same time on a slow device; spin uses a capped step.
    const raw = clock.getDelta();
    elapsed += Math.min(0.5, raw);
    update(elapsed, Math.min(0.1, raw));
    renderer.render(scene, camera);
  }
  frame();

  return {
    setProgress(p) {
      progress = clamp01(p);
    },
    setActive(v) {
      active = v;
    },
    turn(deg) {
      dragAz += deg;
    },
    dispose() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      building.dispose();
      scene.traverse((o) => o.geometry?.dispose());
      [plinthMat, topMat, ringMat, trunkMat].forEach((m) => m.dispose());
      siteTex.dispose();
      envTex.dispose();
      pmrem.dispose();
      room.dispose?.();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
