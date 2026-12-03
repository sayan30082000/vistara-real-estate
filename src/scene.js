import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/* The construction timeline. `start` is a point on the 0..1 progress line. */
export const STAGES = [
  {
    start: 0.0,
    short: 'Site',
    name: 'Site preparation',
    desc: 'Surveyed, fenced and excavated. Soil is tested before anything is poured.',
  },
  {
    start: 0.12,
    short: 'Foundation',
    name: 'Foundation',
    desc: 'A reinforced concrete raft slab, cured for 28 days before the frame goes up.',
  },
  {
    start: 0.24,
    short: 'Structure',
    name: 'Structure',
    desc: 'Thirteen floors of concrete frame around a central core, about one floor every nine days.',
  },
  {
    start: 0.6,
    short: 'Facade',
    name: 'Facade',
    desc: 'Rendered walls, tiled fins, balconies and a glass corner, closed in floor by floor.',
  },
  {
    start: 0.85,
    short: 'Handover',
    name: 'Handover',
    desc: 'Landscaped, inspected and lit. Keys are handed over on the date in your contract.',
  },
];

/*
 * Photo mode, used to render the stills in public/renders (see scripts/render-stills.mjs):
 *   ?cam=az,el,dist,lookAtY  fixed camera, no drone drift
 *   ?light=0..1              daylight (0) to blue hour (1), independent of the build
 *   ?floors=8                building height
 *   ?fov=30                  lens
 */
const Q = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
const num = (k) => (Q.has(k) && Q.get(k) !== '' && !Number.isNaN(Number(Q.get(k))) ? Number(Q.get(k)) : null);
const SHOT_CAM = Q.has('cam') ? Q.get('cam').split(',').map(Number) : null;
const SHOT_LIGHT = num('light');
const SHOT_FOV = num('fov');

/* Building dimensions */
const clampFloors = (n) => Math.round(Math.min(16, Math.max(4, n)));
const DEFAULT_FLOORS = clampFloors(num('floors') ?? 13);
const FH = 1.3; // floor-to-floor height
const W = 12; // footprint width (x)
const D = 8; // footprint depth (z)
const BASE = 0.5; // top of the foundation slab
const SLAB = 0.22;
const GH = FH - SLAB;
const FX = W / 2 + 0.22; // facade planes sit just outside the slab edges
const FZ = D / 2 + 0.22;
const STRUCT_A = 0.24;
const STRUCT_B = 0.6;
const FACADE_A = 0.6;
const FACADE_B = 0.85;

/* Site */
const PX = 11; // plot half-width
const PZ = 8.5; // plot half-depth
const WALK_Z = 9.6;
const ROAD_Z = 14;

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const seg = (p, a, b) => clamp01((p - a) / (b - a));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeBack = (t) => {
  if (t <= 0) return 0;
  const c1 = 1.4;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function box(w, h, d, mat, { bottom = false, cast = true } = {}) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (bottom) g.translate(0, h / 2, 0);
  const m = new THREE.Mesh(g, mat);
  m.castShadow = cast;
  m.receiveShadow = true;
  return m;
}

/*
 * Camera finish, applied after tone mapping: a gentle film contrast curve, cool shadows and
 * warm highlights, a lens vignette and (for stills) fine grain.
 */
function finishPass() {
  return new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      uVignette: { value: SHOT_CAM ? 0.42 : 0.24 },
      uGrain: { value: SHOT_CAM ? 0.028 : 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse;
      uniform float uVignette;
      uniform float uGrain;
      varying vec2 vUv;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main() {
        vec4 c = texture2D(tDiffuse, vUv);
        vec3 s = clamp(c.rgb, 0.0, 1.0);
        c.rgb = mix(c.rgb, s * s * (3.0 - 2.0 * s), 0.16);
        float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
        c.rgb += mix(vec3(-0.006, 0.0, 0.014), vec3(0.014, 0.006, -0.01), smoothstep(0.1, 0.8, l));
        vec2 d = (vUv - 0.5) * vec2(1.0, 0.86);
        c.rgb *= mix(1.0, smoothstep(0.82, 0.22, length(d)), uVignette);
        c.rgb += (hash(gl_FragCoord.xy) - 0.5) * uGrain;
        gl_FragColor = c;
      }`,
  });
}

function grow(obj, k) {
  obj.visible = k > 0.002;
  obj.scale.y = Math.max(k, 0.002);
}

/*
 * `viewer: true` turns the scene into a small building viewer (the cards in "Our buildings"):
 * its own floor count, a camera that circles the building and can be dragged, lighter rendering.
 */
export function createConstructionScene(canvas, { reducedMotion = false, floors: floorCount, viewer = false } = {}) {
  const FLOORS = floorCount ? clampFloors(floorCount) : DEFAULT_FLOORS;
  const TOP = BASE + FLOORS * FH;
  const FD = (STRUCT_B - STRUCT_A) / FLOORS;
  const FACD = (FACADE_B - FACADE_A) / FLOORS;
  const shot = SHOT_CAM && !viewer; // photo mode is for the hero scene only

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  const small = viewer || Math.min(window.innerWidth, window.innerHeight) < 700;
  // Stills render supersampled (1.5x) and the browser scales them down: smoother edges.
  renderer.setPixelRatio(shot ? 1.5 : Math.min(window.devicePixelRatio, viewer ? 1.5 : small ? 2 : 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.62;
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const rand = mulberry32(42);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1, 0.5, 2500);

  /* ---------- Procedural textures ---------- */
  function canvasTex(w, h, draw, { srgb = true, repeat } = {}) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = maxAniso;
    if (repeat) {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(repeat[0], repeat[1]);
    }
    return t;
  }
  function speckle(g, w, h, count, minA, maxA, size = 2) {
    for (let i = 0; i < count; i++) {
      const v = rand() < 0.5 ? 0 : 255;
      g.fillStyle = `rgba(${v},${v},${v},${lerp(minA, maxA, rand())})`;
      const s = 1 + rand() * size;
      g.fillRect(rand() * w, rand() * h, s, s);
    }
  }
  // Neutral grain: multiplies a material colour, so the colour can still change at runtime.
  const grain = (repeat, strength = 1) =>
    canvasTex(
      256,
      256,
      (g, w, h) => {
        g.fillStyle = '#f2f2f2';
        g.fillRect(0, 0, w, h);
        for (let i = 0; i < 40; i++) {
          const r = 20 + rand() * 60;
          const x = rand() * w;
          const y = rand() * h;
          const grad = g.createRadialGradient(x, y, 0, x, y, r);
          const a = 0.05 * strength;
          grad.addColorStop(0, rand() < 0.5 ? `rgba(0,0,0,${a})` : `rgba(255,255,255,${a})`);
          grad.addColorStop(1, 'rgba(0,0,0,0)');
          g.fillStyle = grad;
          g.fillRect(0, 0, w, h);
        }
        speckle(g, w, h, 9000 * strength, 0.03, 0.12);
      },
      { repeat },
    );

  const plasterTex = canvasTex(
    256,
    256,
    (g, w, h) => {
      g.fillStyle = '#eeede8';
      g.fillRect(0, 0, w, h);
      speckle(g, w, h, 7000, 0.02, 0.07, 1.5);
    },
    { repeat: [2, 2] },
  );
  const tileTex = canvasTex(
    128,
    256,
    (g, w, h) => {
      g.fillStyle = '#16181b';
      g.fillRect(0, 0, w, h);
      const tw = 16;
      const th = 16;
      for (let y = 0; y < h; y += th) {
        for (let x = 0; x < w; x += tw) {
          const v = 30 + Math.floor(rand() * 26) + (rand() < 0.08 ? 25 : 0);
          g.fillStyle = `rgb(${v},${v + 1},${v + 4})`;
          g.fillRect(x + 1, y + 1, tw - 2, th - 2);
        }
      }
    },
    { repeat: [1, 2] },
  );

  /* ---------- Sky, sun, environment ---------- */
  const sky = new Sky();
  sky.scale.setScalar(2000);
  scene.add(sky);
  const skyU = sky.material.uniforms;
  skyU.mieCoefficient.value = 0.004;
  skyU.mieDirectionalG.value = 0.82;

  const SUN_DAY = new THREE.Vector3(0.48, 0.72, 0.5).normalize();
  const SUN_DUSK = new THREE.Vector3(-0.42, -0.03, -0.9).normalize();
  const sunDir = SUN_DAY.clone();

  const hemi = new THREE.HemisphereLight('#e4ecf2', '#7d776a', 0.6);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff2dc', 3.4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(small ? 2048 : 4096, small ? 2048 : 4096);
  Object.assign(sun.shadow.camera, { left: -34, right: 34, top: 34, bottom: -34, near: 1, far: 160 });
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.04;
  sun.shadow.radius = 4;
  scene.add(sun);
  const SUN_COL_DAY = new THREE.Color('#fff2dc');
  const SUN_COL_DUSK = new THREE.Color('#ff9d63');

  const DUSK_SKY = new THREE.Color('#7f95c2');
  const DUSK_GROUND = new THREE.Color('#3a3530');
  const FOG_DAY = new THREE.Color('#cdd8de');
  const FOG_DUSK = new THREE.Color('#5b6576');
  scene.fog = new THREE.Fog(FOG_DAY.clone(), 80, 260);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  let envTex = null;
  let envDusk = -1;
  function refreshEnvironment(dusk) {
    if (envTex && Math.abs(dusk - envDusk) < 0.04) return;
    envDusk = dusk;
    envScene.add(sky);
    const next = pmrem.fromScene(envScene, 0.02).texture;
    scene.add(sky);
    envTex?.dispose();
    envTex = next;
    scene.environment = envTex;
  }

  /* ---------- Materials ---------- */
  const mat = (color, opts = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.9, ...opts });
  const M = {
    // Urban ground: paving with patches of worn grass and planting, not one flat colour.
    ground: mat('#ffffff', {
      roughness: 1,
      map: canvasTex(
        512,
        512,
        (g, w, h) => {
          g.fillStyle = '#a4a69c';
          g.fillRect(0, 0, w, h);
          for (let i = 0; i < 70; i++) {
            const r = 14 + rand() * 60;
            const x = rand() * w;
            const y = rand() * h;
            const green = rand() < 0.55;
            const grad = g.createRadialGradient(x, y, 0, x, y, r);
            const col = green ? `${108 + rand() * 20},${128 + rand() * 18},${86 + rand() * 14}` : `${150 + rand() * 25},${150 + rand() * 22},${142 + rand() * 18}`;
            grad.addColorStop(0, `rgba(${col},${green ? 0.75 : 0.45})`);
            grad.addColorStop(0.7, `rgba(${col},${green ? 0.45 : 0.2})`);
            grad.addColorStop(1, `rgba(${col},0)`);
            g.fillStyle = grad;
            g.fillRect(x - r, y - r, r * 2, r * 2);
          }
          speckle(g, w, h, 26000, 0.03, 0.1);
        },
        { repeat: [9, 9] },
      ),
    }),
    asphalt: mat('#5f6368', { roughness: 0.95, map: grain([60, 1], 1.4) }),
    walk: mat('#cfcdc5', { roughness: 0.95, map: grain([60, 1]) }),
    paint: mat('#e9e9e2', { roughness: 0.7 }),
    pit: mat('#5a4a3a', { roughness: 1, map: grain([3, 3], 2) }),
    soil: mat('#8b765e', { roughness: 1, map: grain([2, 2], 2) }),
    concrete: mat('#c2bfb6', { map: grain([2, 2], 0.7) }),
    core: mat('#b0ada4', { map: grain([1, 1], 0.7) }),
    steel: mat('#2b3035', { metalness: 0.6, roughness: 0.45 }),
    plaster: mat('#ffffff', { map: plasterTex, roughness: 0.88 }),
    tile: mat('#ffffff', { map: tileTex, roughness: 0.55, metalness: 0.1 }),
    frame: mat('#202429', { metalness: 0.5, roughness: 0.4 }),
    rail: new THREE.MeshPhysicalMaterial({
      color: '#d9e7ea',
      metalness: 0,
      roughness: 0.05,
      transparent: true,
      opacity: 0.32,
      envMapIntensity: 1.5,
    }),
    crane: mat('#f2a900', { roughness: 0.55 }),
    fence: mat('#eceee9'),
    fenceStripe: mat('#24557a'),
    stake: mat('#d8cfbc'),
    flag: mat('#f2a900'),
    trunk: mat('#5d4a3b', { roughness: 1 }),
    hedge: mat('#4d6a40', { roughness: 1, map: grain([3, 1], 2) }),
    roofDeck: mat('#8f968d', { map: grain([2, 2], 1.5) }),
    lampHead: mat('#fff4dc', { emissive: '#ffcf8a', emissiveIntensity: 0 }),
  };
  const leafMats = ['#4c6a3c', '#5a7a45', '#66854d', '#4f6f47'].map((c) =>
    mat(c, { roughness: 0.95, map: grain([2, 2], 2.5) }),
  );
  const DIRT = new THREE.Color('#94806a');
  const LAWN = new THREE.Color('#6f8c58');

  /* ---------- Ground, street, neighbourhood ---------- */
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(700, 700), M.ground);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  const road = box(700, 0.02, 7, M.asphalt, { cast: false });
  road.position.set(0, 0.01, ROAD_Z);
  scene.add(road);
  const walk = box(700, 0.14, 2.2, M.walk, { cast: false });
  walk.position.set(0, 0.07, WALK_Z);
  scene.add(walk);
  const kerb = box(700, 0.16, 0.18, M.paint, { cast: false });
  kerb.position.set(0, 0.08, WALK_Z + 1.15);
  scene.add(kerb);
  for (let x = -160; x <= 160; x += 6) {
    const dash = box(2.6, 0.03, 0.16, M.paint, { cast: false });
    dash.position.set(x, 0.02, ROAD_Z);
    scene.add(dash);
  }
  const crossStreet = box(6, 0.02, 200, M.asphalt, { cast: false });
  crossStreet.position.set(-18, 0.012, ROAD_Z - 103.5);
  scene.add(crossStreet);

  const lamps = [];
  for (const x of [-22, 14, 24]) {
    const post = box(0.12, 3.6, 0.12, M.steel, { bottom: true });
    post.position.set(x, 0.14, WALK_Z + 0.8);
    const arm = box(0.9, 0.08, 0.08, M.steel);
    arm.position.set(x - 0.4, 3.7, WALK_Z + 0.8);
    const head = box(0.6, 0.12, 0.26, M.lampHead);
    head.position.set(x - 0.8, 3.62, WALK_Z + 0.8);
    scene.add(post, arm, head);
    lamps.push(head);
  }

  // Neighbouring blocks get real window walls, lit at dusk like the rest of the city.
  const neighbourWin = (() => {
    const cols = 6;
    const rows = 8;
    const cw = 48;
    const ch = 40;
    const glassFill = (g, x, y, w2, h2) => {
      const grad = g.createLinearGradient(0, y, 0, y + h2);
      const v = 70 + Math.floor(rand() * 40);
      grad.addColorStop(0, `rgb(${v + 40},${v + 52},${v + 62})`);
      grad.addColorStop(1, `rgb(${v - 10},${v},${v + 8})`);
      g.fillStyle = grad;
      g.fillRect(x, y, w2, h2);
    };
    const color = canvasTex(cols * cw, rows * ch, (g, w, h) => {
      g.fillStyle = '#dcd8cf';
      g.fillRect(0, 0, w, h);
      speckle(g, w, h, 3000, 0.02, 0.06);
      for (let r = 0; r < rows; r++) {
        g.fillStyle = 'rgba(0,0,0,0.06)';
        g.fillRect(0, r * ch + ch - 3, w, 3);
        for (let c = 0; c < cols; c++) {
          g.fillStyle = '#3a3f44';
          g.fillRect(c * cw + 8, r * ch + 7, cw - 16, ch - 14);
          glassFill(g, c * cw + 10, r * ch + 9, cw - 20, ch - 18);
          g.fillStyle = '#3a3f44';
          g.fillRect(c * cw + cw / 2 - 1, r * ch + 9, 2, ch - 18);
        }
      }
    });
    const ribbon = canvasTex(cols * cw, rows * ch, (g, w, h) => {
      g.fillStyle = '#c9c6bf';
      g.fillRect(0, 0, w, h);
      speckle(g, w, h, 3000, 0.02, 0.06);
      for (let r = 0; r < rows; r++) {
        glassFill(g, 0, r * ch + 8, w, ch - 18);
        g.fillStyle = '#2f3439';
        for (let c = 0; c <= cols * 2; c++) g.fillRect((c * cw) / 2 - 1, r * ch + 8, 2, ch - 18);
      }
    });
    // Glass curtain wall: dark spandrel bands between floor-high glass, thin mullions.
    const curtain = canvasTex(cols * cw, rows * ch, (g, w, h) => {
      g.fillStyle = '#2a2f37';
      g.fillRect(0, 0, w, h);
      for (let r = 0; r < rows; r++) {
        const y = r * ch + 4;
        const gh = ch - 12;
        const grad = g.createLinearGradient(0, y, 0, y + gh);
        const v = 96 + Math.floor(rand() * 30);
        grad.addColorStop(0, `rgb(${v + 28},${v + 44},${v + 62})`);
        grad.addColorStop(1, `rgb(${v - 30},${v - 16},${v})`);
        g.fillStyle = grad;
        g.fillRect(0, y, w, gh);
        g.fillStyle = '#1c2026';
        for (let c = 0; c <= cols * 2; c++) g.fillRect((c * cw) / 2 - 1, y, 2, gh);
      }
    });
    const emissive = canvasTex(cols * cw, rows * ch, (g, w, h) => {
      g.fillStyle = '#000';
      g.fillRect(0, 0, w, h);
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if (rand() < 0.26) {
            const warm = rand();
            g.fillStyle = warm < 0.7 ? `hsl(${32 + rand() * 10},90%,${60 + rand() * 15}%)` : '#e9f0ff';
            g.fillRect(c * cw + 10, r * ch + 9, cw - 20, ch - 18);
          }
        }
      }
    });
    return { color, ribbon, curtain, emissive, cols, rows };
  })();
  const neighbourMats = [];
  const roofMat = mat('#9da29c', { map: grain([2, 2], 1.5) });
  const neighbours = [
    [-8, -40, 12, 9, 13], [12, -34, 9, 10, 10], [27, -24, 10, 9, 14], [34, -6, 8, 8, 6],
    [44, -17, 9, 11, 11], [2, -60, 15, 11, 22], [-28, -52, 11, 11, 11], [28, -50, 11, 9, 17],
    [54, -34, 10, 10, 19], [-46, -44, 10, 10, 8], [-36, -18, 9, 8, 7], [64, -6, 10, 10, 9],
  ];
  // A mix of rendered, brick, stone and glass blocks, like a real street.
  const STYLES = [
    { tex: 'color', tint: '#f4f1ea', roughness: 0.6, metalness: 0.05 },
    { tex: 'ribbon', tint: '#e3e5e4', roughness: 0.45, metalness: 0.15 },
    { tex: 'color', tint: '#cf9d83', roughness: 0.85, metalness: 0 },
    { tex: 'curtain', tint: '#ffffff', roughness: 0.18, metalness: 0.6 },
    { tex: 'color', tint: '#e3d3b8', roughness: 0.75, metalness: 0 },
  ];
  neighbours.forEach(([x, z, w, d, h], i) => {
    const style = STYLES[(i * 3) % STYLES.length];
    const color = neighbourWin[style.tex].clone();
    const emissive = neighbourWin.emissive.clone();
    for (const t of [color, emissive]) {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(w / (neighbourWin.cols * 1.5), h / (neighbourWin.rows * 1.4));
      t.offset.set(rand(), rand());
      t.needsUpdate = true;
    }
    const side = mat(style.tint, {
      map: color,
      emissive: '#ffffff',
      emissiveMap: emissive,
      emissiveIntensity: 0,
      roughness: style.roughness,
      metalness: style.metalness,
    });
    neighbourMats.push(side);
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0), [side, side, roofMat, roofMat, side, side]);
    b.castShadow = b.receiveShadow = true;
    b.position.set(x, 0, z);
    scene.add(b);
    const unit = box(w * 0.3, 1, d * 0.28, M.core, { bottom: true });
    unit.position.set(x + w * 0.15, h, z - d * 0.12);
    scene.add(unit);
  });
  /* ---------- Distant city: a skyline out to the haze instead of an empty plain ---------- */
  {
    const TW = neighbourWin.cols * 1.5; // one texture tile in world units
    const TH = neighbourWin.rows * 1.4;
    const r = mulberry32(77);
    const geos = STYLES.map(() => []);
    for (let gx = -330; gx <= 330; gx += 28) {
      for (let gz = -330; gz <= 330; gz += 28) {
        const x = gx + (r() - 0.5) * 8;
        const z = gz + (r() - 0.5) * 8;
        const dist = Math.hypot(x, z);
        if (dist > 345) continue;
        if (z > -10 ? dist < 118 : dist < 80) continue; // keep the drone's sight lines clear
        if (x > -62 && x < 80 && z > -80 && z < 24) continue; // the near neighbourhood
        if (Math.abs(z - ROAD_Z) < 12) continue; // main road
        if (z < ROAD_Z && Math.abs(x + 18) < 12) continue; // cross street
        if (r() < 0.12) continue; // the odd empty lot
        const w = 10 + r() * 12;
        const d = 10 + r() * 12;
        const tall = r() < 0.13;
        const h = tall ? 38 + r() * 46 : 7 + r() * r() * 30;
        const s = tall ? (r() < 0.6 ? 3 : 1) : Math.floor(r() * STYLES.length);
        const g = new THREE.BoxGeometry(w, h, d).translate(x, h / 2, z);
        const uv = g.attributes.uv;
        const ou = Math.floor(r() * neighbourWin.cols) / neighbourWin.cols;
        const ov = Math.floor(r() * neighbourWin.rows) / neighbourWin.rows;
        for (let f = 0; f < 6; f++) {
          for (let k = 0; k < 4; k++) {
            const idx = f * 4 + k;
            // Roofs sample a plain strip of the wall texture (no windows).
            if (f === 2 || f === 3) uv.setXY(idx, 0.004, 0.89);
            else uv.setXY(idx, (uv.getX(idx) * (f < 2 ? d : w)) / TW + ou, (uv.getY(idx) * h) / TH + ov);
          }
        }
        geos[s].push(g);
      }
    }
    STYLES.forEach((style, i) => {
      if (!geos[i].length) return;
      const map = neighbourWin[style.tex].clone();
      const emissiveMap = neighbourWin.emissive.clone();
      for (const t of [map, emissiveMap]) {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.needsUpdate = true;
      }
      const m = mat(style.tint, {
        map,
        emissive: '#ffffff',
        emissiveMap,
        emissiveIntensity: 0,
        roughness: style.roughness,
        metalness: style.metalness,
      });
      neighbourMats.push(m);
      const city = new THREE.Mesh(mergeGeometries(geos[i]), m);
      city.matrixAutoUpdate = false;
      scene.add(city);
    });
  }

  const parkMat = mat('#7b955f', { roughness: 1, map: grain([4, 4], 2.5) });
  const park = box(22, 0.03, 16, parkMat, { cast: false });
  park.position.set(-38, 0.015, 2);
  scene.add(park);

  /* ---------- Trees: clustered, lumpy canopies instead of single low-poly balls ---------- */
  function canopyGeo(seed) {
    const r = mulberry32(seed);
    const parts = [];
    // Many small leaf clumps make a broken, airy outline instead of a few big blobs.
    const n = 9 + Math.floor(r() * 4);
    for (let k = 0; k < n; k++) {
      const g = new THREE.IcosahedronGeometry(0.3 + r() * 0.26, 2);
      const pos = g.attributes.position;
      const ph = r() * 10;
      for (let v = 0; v < pos.count; v++) {
        const x = pos.getX(v);
        const y = pos.getY(v);
        const z = pos.getZ(v);
        const s = 1 + Math.sin(x * 9.1 + ph) * Math.cos(y * 8.3 + ph) * Math.sin(z * 9.7) * 0.22;
        pos.setXYZ(v, x * s, y * s, z * s);
      }
      // Clumps sit on a rough dome: wider in the middle, fewer at the top.
      const a = r() * Math.PI * 2;
      const rad = 0.25 + r() * 0.6;
      g.translate(Math.cos(a) * rad, 0.15 + r() * 0.75 * (1 - rad * 0.5), Math.sin(a) * rad);
      parts.push(g);
    }
    const merged = mergeGeometries(parts);
    merged.computeVertexNormals();
    return merged;
  }
  const canopies = [canopyGeo(1), canopyGeo(7), canopyGeo(19)];
  const trunkGeo = new THREE.CylinderGeometry(0.07, 0.11, 1.6, 6);
  trunkGeo.translate(0, 0.8, 0);
  function makeTree(seedish) {
    const t = new THREE.Group();
    const trunk = new THREE.Mesh(trunkGeo, M.trunk);
    trunk.castShadow = true;
    const crown = new THREE.Mesh(canopies[seedish % 3], leafMats[seedish % leafMats.length]);
    crown.position.y = 1.85;
    crown.rotation.y = rand() * Math.PI * 2;
    crown.castShadow = true;
    crown.receiveShadow = true;
    t.add(trunk, crown);
    return t;
  }

  const footprints = neighbours.map(([x, z, w, d]) => [x, z, w / 2 + 1.5, d / 2 + 1.5]);
  const clear = (x, z) =>
    !(Math.abs(x) < PX + 1.5 && Math.abs(z) < PZ + 1.5) &&
    !(z > WALK_Z - 2 && z < ROAD_Z + 4) &&
    !(Math.abs(x + 18) < 4.5 && z < ROAD_Z) &&
    footprints.every(([fx, fz, hw, hd]) => Math.abs(x - fx) > hw || Math.abs(z - fz) > hd);
  let placed = 0;
  for (let tries = 0; placed < 60 && tries < 900; tries++) {
    const inPark = placed < 18;
    const x = inPark ? -38 + (rand() - 0.5) * 20 : (rand() - 0.5) * 140;
    const z = inPark ? 2 + (rand() - 0.5) * 14 : -80 + rand() * 88;
    if (!clear(x, z)) continue;
    const t = makeTree(placed);
    t.position.set(x, 0, z);
    t.scale.setScalar(1 + rand() * 0.7);
    scene.add(t);
    placed++;
  }
  // Street trees along the far pavement
  for (let x = -70; x <= 70; x += 9) {
    if (Math.abs(x) < 4) continue;
    const t = makeTree(Math.abs(x));
    t.position.set(x + (rand() - 0.5) * 2, 0, ROAD_Z + 5.5);
    t.scale.setScalar(1.1 + rand() * 0.4);
    scene.add(t);
  }

  /* ---------- Plot ---------- */
  const plotMat = mat(DIRT.clone(), { roughness: 1, map: grain([6, 5], 1.2) });
  const plot = box(PX * 2, 0.04, PZ * 2, plotMat, { cast: false });
  plot.position.y = 0.02;
  scene.add(plot);

  const path = box(2.6, 0.06, PZ - FZ - 1.0, M.walk, { bottom: true, cast: false });
  path.position.set(-0.4, 0.04, (FZ + 1.0 + PZ) / 2);
  scene.add(path);

  /* Site preparation: fence, stakes, string line, pit, soil mound */
  const fence = new THREE.Group();
  scene.add(fence);
  const addPanel = (x, z, rotY) => {
    const g = new THREE.Group();
    const panel = box(1.96, 1.3, 0.06, M.fence, { bottom: true });
    const stripe = box(1.97, 0.2, 0.07, M.fenceStripe, { bottom: true });
    stripe.position.y = 0.9;
    g.add(panel, stripe);
    g.position.set(x, 0.04, z);
    g.rotation.y = rotY;
    fence.add(g);
  };
  for (let x = -PX + 1; x <= PX - 1; x += 2) {
    addPanel(x, -PZ + 0.05, 0);
    if (Math.abs(x + 0.4) > 1.8) addPanel(x, PZ - 0.05, 0); // a gate at the front
  }
  for (let z = -PZ + 1; z <= PZ - 1; z += 2) {
    addPanel(-PX + 0.05, z, Math.PI / 2);
    addPanel(PX - 0.05, z, Math.PI / 2);
  }

  const stakes = [];
  const sx = W / 2 + 1.2;
  const sz = D / 2 + 1.2;
  const stakePts = [[-sx, -sz], [0, -sz], [sx, -sz], [sx, 0], [sx, sz], [0, sz], [-sx, sz], [-sx, 0]];
  for (const [x, z] of stakePts) {
    const g = new THREE.Group();
    const post = box(0.08, 0.8, 0.08, M.stake, { bottom: true });
    const flag = box(0.12, 0.14, 0.12, M.flag, { bottom: true });
    flag.position.y = 0.8;
    g.add(post, flag);
    g.position.set(x, 0.04, z);
    scene.add(g);
    stakes.push(g);
  }
  const stringGeo = new THREE.BufferGeometry().setFromPoints(
    [[-sx, -sz], [sx, -sz], [sx, sz], [-sx, sz], [-sx, -sz]].map(([x, z]) => new THREE.Vector3(x, 0.5, z)),
  );
  const stringLine = new THREE.Line(stringGeo, new THREE.LineBasicMaterial({ color: '#ffffff' }));
  scene.add(stringLine);

  const pit = box(W + 2, 0.03, D + 2, M.pit, { cast: false });
  pit.position.y = 0.045;
  scene.add(pit);

  const mound = new THREE.Mesh(new THREE.SphereGeometry(2.4, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), M.soil);
  mound.position.set(-8.6, 0.04, 6.4);
  mound.castShadow = mound.receiveShadow = true;
  scene.add(mound);

  /* Foundation */
  const rebarPts = [];
  const rw = W + 1.1;
  const rd = D + 1.1;
  for (let x = -rw / 2; x <= rw / 2 + 0.01; x += 0.55) rebarPts.push(x, 0.44, -rd / 2, x, 0.44, rd / 2);
  for (let z = -rd / 2; z <= rd / 2 + 0.01; z += 0.55) rebarPts.push(-rw / 2, 0.44, z, rw / 2, 0.44, z);
  const rebarGeo = new THREE.BufferGeometry();
  rebarGeo.setAttribute('position', new THREE.Float32BufferAttribute(rebarPts, 3));
  const rebarMat = new THREE.LineBasicMaterial({ color: '#8d4c2c', transparent: true, opacity: 0 });
  const rebar = new THREE.LineSegments(rebarGeo, rebarMat);
  scene.add(rebar);

  const foundation = box(W + 1.4, 0.5, D + 1.4, M.concrete);
  scene.add(foundation);

  const pallets = new THREE.Group();
  pallets.position.set(8.2, 0.04, 6.6);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 2; j++) {
      const blocks = box(0.9, 0.5, 0.9, M.core, { bottom: true });
      blocks.position.set(i * 1.0 - 1, j * 0.5, 0);
      pallets.add(blocks);
    }
  }
  for (let i = 0; i < 4; i++) {
    const beam = box(3.2, 0.16, 0.18, M.steel, { bottom: true });
    beam.position.set(0, i * 0.17, -1.2 + (i % 2) * 0.05);
    pallets.add(beam);
  }
  scene.add(pallets);

  /* ---------- Structure: core, columns and slabs ---------- */
  const colX = [-5.4, -1.8, 1.8, 5.4];
  const colZ = [-3.4, 0, 3.4];
  const floors = [];
  for (let i = 0; i < FLOORS; i++) {
    const y0 = BASE + i * FH;
    const core = box(3, FH, 2.4, M.core, { bottom: true });
    core.position.set(0, y0, -0.2);
    scene.add(core);
    const cols = [];
    for (const x of colX) {
      for (const z of colZ) {
        if (Math.abs(x) < 2 && z === 0) continue; // the core sits here
        const c = box(0.4, GH, 0.4, M.concrete, { bottom: true });
        c.position.set(x, y0, z);
        scene.add(c);
        cols.push(c);
      }
    }
    const slab = box(W + 0.4, SLAB, D + 0.4, M.concrete);
    const slabY = y0 + FH - SLAB / 2;
    slab.position.y = slabY;
    scene.add(slab);
    floors.push({ core, cols, slab, slabY });
  }

  const scaffoldPts = [];
  const scW = W + 1.5;
  const scD = D + 1.5;
  const scH = FH * 1.6;
  const perim = [];
  const step = 1.15;
  for (let x = -scW / 2; x <= scW / 2 + 0.01; x += step) perim.push([x, -scD / 2], [x, scD / 2]);
  for (let z = -scD / 2 + step; z < scD / 2 - 0.01; z += step) perim.push([-scW / 2, z], [scW / 2, z]);
  for (const [x, z] of perim) scaffoldPts.push(x, 0, z, x, scH, z);
  for (const y of [0.05, scH * 0.5, scH]) {
    const c = [[-scW / 2, -scD / 2], [scW / 2, -scD / 2], [scW / 2, scD / 2], [-scW / 2, scD / 2], [-scW / 2, -scD / 2]];
    for (let k = 0; k < 4; k++) scaffoldPts.push(c[k][0], y, c[k][1], c[k + 1][0], y, c[k + 1][1]);
  }
  const scaffoldGeo = new THREE.BufferGeometry();
  scaffoldGeo.setAttribute('position', new THREE.Float32BufferAttribute(scaffoldPts, 3));
  const scaffold = new THREE.LineSegments(scaffoldGeo, new THREE.LineBasicMaterial({ color: '#7d878d' }));
  scene.add(scaffold);

  /* ---------- Facade ---------- */
  // Each wall segment gets one texture covering all floors; every floor's panel samples its own row,
  // so lit windows vary across the whole building instead of repeating.
  const litMats = [];
  function windowWallMaterial(widthUnits, cols, { kind = 'wall' } = {}) {
    const cw = Math.round((widthUnits / cols) * 72);
    const ch = 94;
    const w = cw * cols;
    const h = ch * FLOORS;
    const cells = [];
    for (let r = 0; r < FLOORS; r++) {
      for (let c = 0; c < cols; c++) {
        cells.push({
          r,
          c,
          lit: r === 0 ? true : rand() < (kind === 'glass' ? 0.3 : 0.4),
          warm: rand(),
          shade: rand(),
          blind: rand() < 0.25 ? 0.15 + rand() * 0.35 : 0,
        });
      }
    }
    const rect = (cell) => {
      const x = cell.c * cw;
      const y = (FLOORS - 1 - cell.r) * ch; // canvas top = top floor
      if (kind === 'glass') return { x, y, gx0: x, gx1: x + cw, gy0: y + ch * 0.2, gy1: y + ch };
      if (kind === 'doors') return { x, y, gx0: x + 3, gx1: x + cw - 3, gy0: y + ch * 0.2, gy1: y + ch };
      if (cell.r === 0) return { x, y, gx0: x + cw * 0.06, gx1: x + cw * 0.94, gy0: y + ch * 0.24, gy1: y + ch * 0.99 };
      return { x, y, gx0: x + cw * 0.18, gx1: x + cw * 0.82, gy0: y + ch * 0.24, gy1: y + ch * 0.8 };
    };
    const map = canvasTex(w, h, (g) => {
      if (kind === 'glass') {
        g.fillStyle = '#4f6f84';
        g.fillRect(0, 0, w, h);
      } else {
        g.fillStyle = '#efeee9';
        g.fillRect(0, 0, w, h);
        speckle(g, w, h, w * h * 0.06, 0.02, 0.06, 1.5);
      }
      for (const cell of cells) {
        const R = rect(cell);
        const gw = R.gx1 - R.gx0;
        const gh = R.gy1 - R.gy0;
        if (kind === 'glass') {
          const v = 70 + cell.shade * 30;
          g.fillStyle = `rgb(${v - 10},${v + 18},${v + 38})`;
          g.fillRect(R.gx0, R.gy0, gw, gh);
          g.fillStyle = '#26333d'; // spandrel band at each floor line
          g.fillRect(R.x, R.y, cw, ch * 0.2);
          g.fillStyle = '#1c242b';
          g.fillRect(R.x, R.y, 3, ch);
          continue;
        }
        // frame, glass, interior depth
        g.fillStyle = '#23282d';
        g.fillRect(R.gx0 - 4, R.gy0 - 4, gw + 8, gh + 8);
        const grad = g.createLinearGradient(0, R.gy0, 0, R.gy1);
        const base = 38 + cell.shade * 22;
        grad.addColorStop(0, `rgb(${base + 14},${base + 22},${base + 30})`);
        grad.addColorStop(1, `rgb(${base - 6},${base},${base + 6})`);
        g.fillStyle = grad;
        g.fillRect(R.gx0, R.gy0, gw, gh);
        if (cell.blind) {
          g.fillStyle = 'rgba(214,206,190,0.85)';
          g.fillRect(R.gx0, R.gy0, gw, gh * cell.blind);
        }
        g.fillStyle = '#23282d';
        const panes = kind === 'doors' ? 3 : 2;
        for (let k = 1; k < panes; k++) g.fillRect(R.gx0 + (gw * k) / panes - 2, R.gy0, 4, gh);
        if (kind !== 'doors') g.fillRect(R.gx0, R.gy0 + gh * 0.28, gw, 3);
        if (kind === 'wall' && cell.r > 0) {
          g.fillStyle = 'rgba(0,0,0,0.05)'; // faint floor joint in the render
          g.fillRect(R.x, R.y + ch - 2, cw, 2);
        }
      }
    });
    const emissiveMap = canvasTex(w, h, (g) => {
      g.fillStyle = '#000';
      g.fillRect(0, 0, w, h);
      for (const cell of cells) {
        if (!cell.lit) continue;
        const R = rect(cell);
        const gw = R.gx1 - R.gx0;
        const gh = R.gy1 - R.gy0;
        const grad = g.createLinearGradient(0, R.gy0, 0, R.gy1);
        if (cell.warm < 0.72) {
          grad.addColorStop(0, `hsl(${30 + cell.warm * 14},95%,${58 + cell.shade * 14}%)`);
          grad.addColorStop(1, `hsl(${26 + cell.warm * 14},90%,${42 + cell.shade * 12}%)`);
        } else {
          grad.addColorStop(0, '#f2f6ff');
          grad.addColorStop(1, '#b9c6dc');
        }
        g.fillStyle = grad;
        g.fillRect(R.gx0, R.gy0 + (kind === 'glass' ? 0 : gh * cell.blind), gw, gh * (1 - (kind === 'glass' ? 0 : cell.blind)));
      }
    });
    let m;
    if (kind === 'glass') {
      m = new THREE.MeshStandardMaterial({
        map,
        metalness: 0.9,
        roughness: 0.06,
        envMapIntensity: 2.2,
        emissive: '#ffffff',
        emissiveMap,
        emissiveIntensity: 0,
      });
    } else {
      m = new THREE.MeshStandardMaterial({
        map,
        roughness: 0.6,
        metalness: 0.05,
        emissive: '#ffffff',
        emissiveMap,
        emissiveIntensity: 0,
      });
    }
    litMats.push(m);
    return m;
  }

  function floorPlane(len, i, material) {
    const g = new THREE.PlaneGeometry(len, FH);
    g.translate(0, FH / 2, 0);
    const uv = g.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setY(k, (i + uv.getY(k)) / FLOORS);
    const m = new THREE.Mesh(g, material);
    m.receiveShadow = true;
    m.castShadow = true;
    return m;
  }

  // Facade layout per face: [type, from, to, cols]. Front reads like the reference:
  // tiled dark fins framing stacked balconies, a rendered wall with punched windows, a glass corner.
  const FRONT = [
    ['fin', -FX, -FX + 0.45],
    ['loggia', -FX + 0.45, -2.75],
    ['fin', -2.75, -2.3],
    ['wall', -2.3, 1.5, 2],
    ['fin', 1.5, 1.95],
    ['loggia', 1.95, 4.45],
    ['fin', 4.45, 4.9],
    ['glass', 4.9, FX, 2],
  ];
  const RIGHT = [
    ['glass', FZ - 3.2, FZ, 5],
    ['wall', -FZ, FZ - 3.2, 3],
  ];
  const BACK = [
    ['wall', -FX, -1, 3],
    ['fin', -1, -0.55],
    ['wall', -0.55, FX, 4],
  ];
  const LEFT = [
    ['wall', -FZ, -0.4, 2],
    ['fin', -0.4, 0.05],
    ['wall', 0.05, FZ, 2],
  ];
  const faces = [
    { layout: FRONT, place: (c, out) => [c, out ? FZ + out : FZ], rotY: 0, axis: 'x' },
    { layout: BACK, place: (c, out) => [c, -(FZ + (out || 0))], rotY: Math.PI, axis: 'x' },
    { layout: RIGHT, place: (c, out) => [FX + (out || 0), c], rotY: Math.PI / 2, axis: 'z' },
    { layout: LEFT, place: (c, out) => [-(FX + (out || 0)), c], rotY: -Math.PI / 2, axis: 'z' },
  ];
  faces.forEach((f) => {
    f.mats = f.layout.map(([type, a, b, cols]) => {
      if (type === 'wall') return windowWallMaterial(b - a, cols);
      if (type === 'glass') return windowWallMaterial(b - a, cols, { kind: 'glass' });
      if (type === 'loggia') return windowWallMaterial(b - a, 1, { kind: 'doors' });
      return null;
    });
  });

  const facades = [];
  for (let i = 0; i < FLOORS; i++) {
    const g = new THREE.Group();
    g.position.y = BASE + i * FH;
    for (const f of faces) {
      f.layout.forEach(([type, a, b], k) => {
        const len = b - a;
        const c = (a + b) / 2;
        if (type === 'fin') {
          const fin = f.axis === 'x' ? box(len, FH, 0.7, M.tile, { bottom: true }) : box(0.7, FH, len, M.tile, { bottom: true });
          const [x, z] = f.place(c, 0.25);
          fin.position.set(x, 0, z);
          g.add(fin);
          return;
        }
        if (type === 'wall' || type === 'glass') {
          const plane = floorPlane(len, i, f.mats[k]);
          const [x, z] = f.place(c, 0.005);
          plane.position.set(x, 0, z);
          plane.rotation.y = f.rotY;
          g.add(plane);
          return;
        }
        // loggia: recessed doors, projecting balcony with glass railing (front face only)
        const doors = floorPlane(len, i, f.mats[k]);
        doors.position.set(c, 0, FZ - 0.32);
        g.add(doors);
        const soffit = box(len, 0.06, 0.34, M.plaster, { cast: false });
        soffit.position.set(c, FH - 0.03, FZ - 0.15);
        g.add(soffit);
        if (i > 0) {
          const deck = box(len, 0.16, 1.4, M.plaster);
          deck.position.set(c, 0.08, FZ + 0.38);
          const glassRail = box(len - 0.06, 0.62, 0.03, M.rail, { bottom: true, cast: false });
          glassRail.position.set(c, 0.16, FZ + 1.06);
          const handrail = box(len - 0.06, 0.04, 0.06, M.frame, { bottom: true });
          handrail.position.set(c, 0.78, FZ + 1.06);
          g.add(deck, glassRail, handrail);
        }
      });
    }
    if (i === 0) {
      const canopy = box(4.6, 0.18, 2.2, M.frame);
      canopy.position.set(-0.4, GH + 0.1, FZ + 1.1);
      g.add(canopy);
    }
    scene.add(g);
    facades.push(g);
  }

  /* Crown: fins rise past the roof, white frames cap the balcony stacks (reference 01 and 02) */
  const roof = new THREE.Group();
  roof.position.y = TOP;
  const crownH = 1.6;
  FRONT.forEach(([type, a, b]) => {
    if (type !== 'fin') return;
    const f = box(b - a, crownH, 0.7, M.tile, { bottom: true });
    f.position.set((a + b) / 2, 0, FZ + 0.25);
    roof.add(f);
  });
  FRONT.forEach(([type, a, b]) => {
    if (type !== 'loggia') return;
    const cap = box(b - a + 0.9, 0.45, 1.1, M.plaster, { bottom: true });
    cap.position.set((a + b) / 2, crownH - 0.05, FZ + 0.35);
    roof.add(cap);
  });
  const parapetH = 0.6;
  for (const [w, d, x, z] of [
    [2 * FX, 0.2, 0, -FZ + 0.1], [0.2, 2 * FZ, -FX + 0.1, 0], [0.2, 2 * FZ - 3.2, FX - 0.1, -1.6],
    [2 * FX - 1.4, 0.2, -0.7, FZ - 0.1],
  ]) {
    const p = box(w, parapetH, d, M.plaster, { bottom: true });
    p.position.set(x, 0, z);
    roof.add(p);
  }
  const glassScreen = box(1.35, 1.1, 0.06, M.rail, { bottom: true, cast: false });
  glassScreen.position.set((4.9 + FX) / 2, 0, FZ);
  const glassScreen2 = box(0.06, 1.1, 3.2, M.rail, { bottom: true, cast: false });
  glassScreen2.position.set(FX, 0, FZ - 1.6);
  const plant = box(3.2, 1.4, 2.6, M.core, { bottom: true });
  plant.position.set(-0.2, 0, -1.2);
  const deck = box(4.4, 0.12, 2.6, M.roofDeck, { bottom: true });
  deck.position.set(3, 0, -1.4);
  roof.add(glassScreen, glassScreen2, plant, deck);
  scene.add(roof);

  /* Warm uplights wash the front facade after dark */
  const uplights = [];
  for (const x of [-4.3, -0.4, 3.4]) {
    const l = new THREE.SpotLight('#ffc98a', 0, 26, 0.42, 0.9, 1.6);
    l.position.set(x, 0.25, FZ + 2.4);
    l.target.position.set(x, TOP * 0.7, FZ);
    scene.add(l, l.target);
    uplights.push(l);
  }

  /* ---------- Tower crane ---------- */
  const crane = new THREE.Group();
  crane.position.set(9.6, 0, -2.6);
  scene.add(crane);
  const lattice = () => {
    const t = canvasTex(64, 64, (g) => {
      g.strokeStyle = '#fff';
      g.lineWidth = 7;
      g.strokeRect(3.5, 3.5, 57, 57);
      g.lineWidth = 4;
      g.beginPath();
      g.moveTo(0, 64);
      g.lineTo(64, 0);
      g.stroke();
    }, { srgb: false });
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  };
  const mastTex = lattice();
  const mastMat = new THREE.MeshStandardMaterial({
    color: '#f2a900',
    alphaMap: mastTex,
    alphaTest: 0.5,
    side: THREE.DoubleSide,
    roughness: 0.55,
  });
  const mast = box(0.7, 1, 0.7, mastMat, { bottom: true });
  const craneFoot = box(2.2, 0.5, 2.2, M.concrete, { bottom: true });
  crane.add(mast, craneFoot);
  const head = new THREE.Group();
  crane.add(head);
  const jibTex = lattice();
  jibTex.repeat.set(17 / 0.5, 1);
  const jibMat = mastMat.clone();
  jibMat.alphaMap = jibTex;
  const jib = box(17, 0.5, 0.5, jibMat);
  jib.position.set(-5, 0.25, 0);
  const apex = box(0.36, 2.6, 0.36, M.crane, { bottom: true });
  apex.position.y = 0.5;
  const counterweight = box(1.4, 1.1, 0.9, M.core);
  counterweight.position.set(2.8, -0.2, 0);
  const cab = box(0.9, 0.9, 0.9, M.crane);
  cab.position.set(0.1, -0.35, 0.8);
  const tieGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-10.5, 0.5, 0), new THREE.Vector3(0, 3.1, 0), new THREE.Vector3(3.4, 0.5, 0),
  ]);
  const ties = new THREE.Line(tieGeo, new THREE.LineBasicMaterial({ color: '#4a4f53' }));
  const trolley = box(0.6, 0.22, 0.6, M.steel);
  const cable = box(0.035, 1, 0.035, M.steel, { bottom: true, cast: false });
  const load = new THREE.Group();
  for (let k = 0; k < 3; k++) {
    const b = box(2.4, 0.16, 0.18, M.steel);
    b.position.set(0, k * 0.17, (k - 1) * 0.2);
    load.add(b);
  }
  head.add(jib, apex, counterweight, cab, ties, trolley, cable, load);

  /* ---------- Landscaping ---------- */
  const trees = [];
  const treeSpots = [
    [-8.6, 7.2], [-5.6, 7.6], [4.6, 7.6], [8.6, 7.2], [-9.6, -6], [-9.8, -2], [-9.6, 2.4],
    [9.8, 2.6], [9.8, -1.4], [-5, -7.4], [0, -7.6], [5, -7.4], [9.6, -6.2],
  ];
  treeSpots.forEach(([x, z], i) => {
    const t = makeTree(i + 3);
    t.position.set(x, 0.04, z);
    t.userData = { s: 0.9 + rand() * 0.4, t0: 0.87 + i * 0.005 };
    scene.add(t);
    trees.push(t);
  });
  const hedges = [];
  for (const [w, x, z] of [[6.4, -6.4, PZ - 0.6], [6.4, 5.6, PZ - 0.6]]) {
    const h = box(w, 0.65, 0.7, M.hedge, { bottom: true });
    h.position.set(x, 0.04, z);
    scene.add(h);
    hedges.push(h);
  }

  /* ---------- Traffic ---------- */
  const cars = [];
  const carCols = ['#e7e8e4', '#3d4b56', '#aeb4b8', '#27466a', '#c9b48f', '#5a6b5e', '#1c1f22'];
  const glassDark = mat('#1b252c', { metalness: 0.6, roughness: 0.15 });
  const tail = mat('#3a0d0d', { emissive: '#ff2a1a', emissiveIntensity: 0 });
  const headL = mat('#fffbe8', { emissive: '#fff1c8', emissiveIntensity: 0 });
  for (let i = 0; i < 9; i++) {
    const car = new THREE.Group();
    const body = box(1.9, 0.5, 0.9, mat(carCols[i % carCols.length], { metalness: 0.55, roughness: 0.3 }), { bottom: true });
    body.position.y = 0.12;
    const cabin = box(1.05, 0.4, 0.8, glassDark, { bottom: true });
    cabin.position.set(-0.1, 0.62, 0);
    const tl = box(0.04, 0.12, 0.7, tail, { cast: false });
    tl.position.set(-0.96, 0.48, 0);
    const hl = box(0.04, 0.12, 0.7, headL, { cast: false });
    hl.position.set(0.96, 0.48, 0);
    car.add(body, cabin, tl, hl);
    const dir = i % 2 ? 1 : -1;
    car.position.set(0, 0, dir > 0 ? ROAD_Z - 1.6 : ROAD_Z + 1.6);
    car.rotation.y = dir > 0 ? 0 : Math.PI;
    car.userData = { dir, offset: rand() * 200, speed: 5 + rand() * 3 };
    scene.add(car);
    cars.push(car);
  }

  /* ---------- Drone camera ---------- */
  // Flight path keyed to build progress: [p, azimuth deg, elevation deg, distance, look-at height]
  const FLIGHT = [
    [0.0, -155, 70, 80, 0.0],
    [0.12, -130, 61, 62, 0.5],
    [0.24, -100, 52, 54, 2.2],
    [0.42, -62, 40, 50, 6.0],
    [0.6, -24, 30, 50, 8.6],
    [0.75, 2, 22, 50, 9.4],
    [0.88, 18, 15, 52, 9.6],
    [1.0, 27, 10, 55, 9.9],
  ];
  const catmull = (a, b, c, d, t) =>
    0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
  function flight(p) {
    let i = 0;
    while (i < FLIGHT.length - 2 && p > FLIGHT[i + 1][0]) i++;
    const k0 = FLIGHT[Math.max(0, i - 1)];
    const k1 = FLIGHT[i];
    const k2 = FLIGHT[i + 1];
    const k3 = FLIGHT[Math.min(FLIGHT.length - 1, i + 2)];
    const t = clamp01((p - k1[0]) / (k2[0] - k1[0]));
    return [1, 2, 3, 4].map((j) => catmull(k0[j], k1[j], k2[j], k3[j], t));
  }

  /* ---------- Post-processing: ambient occlusion, glow, tone mapping ---------- */
  let composer = null;
  let bloom = null;
  let gtao = null;
  try {
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    composer = new EffectComposer(renderer, rt);
    composer.addPass(new RenderPass(scene, camera));
    if (!small) {
      gtao = new GTAOPass(scene, camera, 1, 1);
      gtao.updateGtaoMaterial({ radius: 0.9, distanceExponent: 1.6, thickness: 1.2, scale: 1, samples: 12 });
      gtao.blendIntensity = 0.85;
      composer.addPass(gtao);
    }
    bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0, 0.4, 1.0);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
    composer.addPass(finishPass());
  } catch (err) {
    composer = null;
  }

  let fit = 1;
  let layout = 'wide';
  let vw = 1;
  let vh = 1;
  function resize() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    vw = w;
    vh = h;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const portrait = camera.aspect < 0.9;
    camera.fov = viewer ? 30 : (shot ? SHOT_FOV : null) ?? (portrait ? 46 : 36);
    const hHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
    if (viewer) {
      // Distance that fits the plot and the building (with the crane) in the frame, at any angle.
      const vHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      const radius = Math.max(15, (TOP + 6) * 0.58);
      fit = radius / Math.min(vHalf, hHalf);
    } else if (w >= 960) {
      layout = 'wide';
      fit = Math.max(1, 18 / hHalf / 33);
    } else if (portrait) {
      layout = 'portrait';
      fit = 10.5 / hHalf / 33;
    } else {
      layout = 'mid';
      fit = 16 / hHalf / 33;
    }
    camera.updateProjectionMatrix();
    if (composer) {
      composer.setPixelRatio(renderer.getPixelRatio());
      composer.setSize(w, h);
    }
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();

  const target = new THREE.Vector3();
  let focus = 0; // 0 while the headline is on screen, 1 once it has gone
  let focusShown = 0;
  let prevAz = null;
  let roll = 0;
  let prevTime = 0;

  // Viewer orbit: automatic spin plus what the visitor has dragged.
  let spin = 0;
  let dragAz = 0;
  let dragEl = 0;
  let orbitAz = 0;
  let orbitEl = 0;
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
    dragAz -= (e.clientX - lastX) * 0.4;
    // Vertical drags scroll the page on touch screens, so only a mouse tilts the view.
    if (e.pointerType === 'mouse') dragEl = THREE.MathUtils.clamp(dragEl + (e.clientY - lastY) * 0.25, -14, 38);
    lastX = e.clientX;
    lastY = e.clientY;
  };
  const onUp = () => (dragging = false);
  if (viewer) {
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
  }

  function update(p, time) {
    /* Site */
    const stakeK = easeOut(seg(p, 0, 0.05)) * (1 - seg(p, 0.15, 0.19));
    stakes.forEach((s) => grow(s, stakeK));
    stringLine.visible = stakeK > 0.95;

    const fenceK = easeOut(seg(p, 0, 0.045)) * (1 - easeInOut(seg(p, 0.85, 0.89)));
    grow(fence, fenceK);

    const moundK = easeOut(seg(p, 0.03, 0.1)) * (1 - easeInOut(seg(p, 0.22, 0.32)));
    mound.visible = moundK > 0.002;
    mound.scale.set(Math.max(moundK, 0.002), Math.max(moundK * 0.55, 0.002), Math.max(moundK, 0.002));

    const pitK = easeOut(seg(p, 0.04, 0.11));
    pit.visible = pitK > 0.002 && p < 0.25;
    pit.scale.set(Math.max(pitK, 0.002), 1, Math.max(pitK, 0.002));

    /* Foundation */
    rebar.visible = p > 0.12 && p < 0.25;
    rebarMat.opacity = seg(p, 0.12, 0.15);
    const fK = easeInOut(seg(p, 0.15, 0.235));
    foundation.visible = fK > 0.002;
    foundation.position.y = lerp(-0.3, 0.25, fK);

    const palK = easeBack(seg(p, 0.17, 0.21)) * (1 - seg(p, 0.83, 0.86));
    pallets.visible = palK > 0.002;
    pallets.scale.setScalar(Math.max(palK, 0.002));

    /* Structure */
    const built = seg(p, STRUCT_A, STRUCT_B) * FLOORS;
    floors.forEach((f, i) => {
      const a = STRUCT_A + i * FD;
      grow(f.core, easeOut(seg(p, a - 0.01, a + 0.016)));
      const cK = easeOut(seg(p, a, a + FD * 0.62));
      f.cols.forEach((c) => grow(c, cK));
      const sK = easeOut(seg(p, a + FD * 0.5, a + FD));
      f.slab.visible = sK > 0.002;
      f.slab.position.y = f.slabY + (1 - sK) * 1.6;
    });

    const scaffK = seg(p, 0.27, 0.3) * (1 - seg(p, 0.64, 0.7));
    grow(scaffold, scaffK);
    scaffold.position.y = BASE + Math.max(0, Math.min(built, FLOORS) - 1) * FH;

    /* Crane */
    const buildingTop = BASE + built * FH;
    const mastH = Math.max(7.5, buildingTop + 4.2);
    mast.scale.y = mastH;
    mastTex.repeat.set(1, mastH / 0.7);
    head.position.y = mastH;
    const craneIn = easeOut(seg(p, 0.16, 0.235));
    const craneOut = easeInOut(seg(p, 0.84, 0.91));
    crane.visible = craneIn > 0.002 && craneOut < 0.998;
    crane.position.y = -(1 - craneIn) * (mastH + 3) - craneOut * (mastH + 3.5);
    head.rotation.y = 0.15 + Math.sin(time * 0.17) * 0.45;
    const trolleyX = -7 + Math.sin(time * 0.37) * 3.2;
    const drop = 2.8 + Math.sin(time * 0.29) * 1.2;
    trolley.position.set(trolleyX, -0.12, 0);
    cable.position.set(trolleyX, -drop + 0.5, 0);
    cable.scale.y = drop - 0.6;
    load.position.set(trolleyX, -drop, 0);

    /* Facade */
    facades.forEach((g, i) => grow(g, easeOut(seg(p, FACADE_A + i * FACD, FACADE_A + i * FACD + 0.035))));
    grow(roof, easeOut(seg(p, 0.81, 0.86)));

    /* Handover */
    const lawnK = easeInOut(seg(p, 0.86, 0.95));
    plotMat.color.lerpColors(DIRT, LAWN, lawnK);
    grow(path, lawnK);
    hedges.forEach((h) => grow(h, easeOut(seg(p, 0.9, 0.96))));
    trees.forEach((t) => {
      const k = easeBack(seg(p, t.userData.t0, t.userData.t0 + 0.06)) * t.userData.s;
      t.visible = k > 0.002;
      t.scale.setScalar(Math.max(k, 0.002));
    });

    /* Light: midday sun to blue hour, sun setting behind the building */
    const lp = (shot ? SHOT_LIGHT : null) ?? p;
    const dusk = easeInOut(seg(lp, 0.84, 1));
    sunDir.lerpVectors(SUN_DAY, SUN_DUSK, dusk).normalize();
    skyU.sunPosition.value.copy(sunDir);
    skyU.turbidity.value = lerp(3.2, 7.5, dusk);
    skyU.rayleigh.value = lerp(1.1, 3.0, dusk);
    sun.position.copy(sunDir).multiplyScalar(80);
    sun.intensity = lerp(4.2, 0.0, dusk);
    sun.color.lerpColors(SUN_COL_DAY, SUN_COL_DUSK, dusk);
    hemi.intensity = lerp(0.6, 1.15, dusk);
    hemi.color.set('#e4ecf2').lerp(DUSK_SKY, dusk);
    hemi.groundColor.set('#7d776a').lerp(DUSK_GROUND, dusk);
    renderer.toneMappingExposure = lerp(0.6, 1.05, dusk);
    scene.fog.color.lerpColors(FOG_DAY, FOG_DUSK, dusk);
    refreshEnvironment(dusk);
    scene.environmentIntensity = lerp(0.55, 1.1, dusk);
    const night = easeOut(seg(lp, 0.88, 1));
    litMats.forEach((m) => (m.emissiveIntensity = night * 0.85));
    neighbourMats.forEach((m) => (m.emissiveIntensity = night * 0.6));
    M.lampHead.emissiveIntensity = night * 5;
    uplights.forEach((l) => (l.intensity = night * 160));
    tail.emissiveIntensity = night * 4;
    headL.emissiveIntensity = night * 5;
    if (bloom) bloom.strength = night * 0.45;

    /* Traffic */
    cars.forEach((c) => {
      const { dir, offset, speed } = c.userData;
      const run = reducedMotion ? offset : offset + time * speed;
      c.position.x = dir * ((((run % 200) + 200) % 200) - 100);
    });

    /* Drone: fly the path, hover in place, bank into turns */
    const dt = Math.min(0.1, Math.max(0.001, time - prevTime));
    prevTime = time;
    if (viewer) {
      // Fly in from high and far, then circle slowly; dragging turns and tilts the view.
      const intro = reducedMotion ? 1 : easeInOut(clamp01(time / 3.2));
      if (!reducedMotion && !dragging) spin += dt * 4.5;
      orbitAz += (spin + dragAz - orbitAz) * Math.min(1, dt * 6);
      orbitEl += (dragEl - orbitEl) * Math.min(1, dt * 6);
      const az = 28 + orbitAz - (1 - intro) * 50;
      const el = THREE.MathUtils.clamp(lerp(46, 19, intro) + orbitEl, 4, 62);
      const d = fit * lerp(1.45, 1, intro);
      const azR = THREE.MathUtils.degToRad(az);
      const elR = THREE.MathUtils.degToRad(el);
      const ty = TOP * 0.4;
      target.set(0, ty, 0);
      camera.position.set(Math.sin(azR) * Math.cos(elR) * d, ty + Math.sin(elR) * d, Math.cos(azR) * Math.cos(elR) * d);
      camera.lookAt(target);
      camera.clearViewOffset();
      scene.fog.near = d * 2.2;
      scene.fog.far = d * 7;
      return;
    }
    if (shot) {
      const [az, el, dist, ty] = SHOT_CAM;
      const azR = THREE.MathUtils.degToRad(az);
      const elR = THREE.MathUtils.degToRad(el);
      target.set(0, ty, 0);
      camera.position.set(Math.sin(azR) * Math.cos(elR) * dist, ty + Math.sin(elR) * dist, Math.cos(azR) * Math.cos(elR) * dist);
      camera.lookAt(target);
      camera.clearViewOffset();
      scene.fog.near = Math.max(dist, 40) * 2.2;
      scene.fog.far = Math.max(dist, 40) * 7;
      return;
    }
    let [az, el, dist, ty] = flight(p);
    const d = dist * fit;
    if (!reducedMotion) {
      az += Math.sin(time * 0.13) * 2.2;
      el += Math.sin(time * 0.21) * 1.0;
    }
    const azR = THREE.MathUtils.degToRad(az);
    const elR = THREE.MathUtils.degToRad(el);
    const bob = reducedMotion ? 0 : Math.sin(time * 0.9) * 0.16 * fit;
    target.set(0, ty, 0);
    camera.position.set(
      Math.sin(azR) * Math.cos(elR) * d,
      ty + Math.sin(elR) * d + bob,
      Math.cos(azR) * Math.cos(elR) * d,
    );
    camera.lookAt(target);
    if (!reducedMotion) {
      const turnRate = prevAz === null ? 0 : (az - prevAz) / dt;
      const want = THREE.MathUtils.clamp(-turnRate * 0.0025, -0.07, 0.07);
      roll += (want - roll) * Math.min(1, dt * 3);
      camera.rotateZ(roll);
    }
    prevAz = az;

    scene.fog.near = d * 2.2;
    scene.fog.far = d * 7;

    /* Keep the building clear of the headline, then let it take the frame */
    focusShown += (focus - focusShown) * Math.min(1, dt * 2.5);
    if (layout === 'wide') {
      camera.setViewOffset(vw, vh, -vw * lerp(0.22, 0.13, focusShown), -vh * 0.03, vw, vh);
    } else if (layout === 'portrait') {
      camera.setViewOffset(vw, vh, 0, vh * lerp(-0.16, 0.07, focusShown), vw, vh);
    } else {
      camera.setViewOffset(vw, vh, 0, vh * lerp(-0.12, 0.04, focusShown), vw, vh);
    }
  }

  let progress = 0;
  let active = true;
  let raf = 0;
  const clock = new THREE.Clock();
  function frame() {
    raf = requestAnimationFrame(frame);
    if (!active || document.hidden) return;
    // Photo mode: once the build position is set, render a few frames, then hold still.
    if (shot && shotFrames >= 3) return;
    update(progress, clock.getElapsedTime());
    if (composer) composer.render();
    else renderer.render(scene, camera);
    if (shot && progressSet && ++shotFrames === 3) document.documentElement.dataset.shotReady = '1';
  }
  let shotFrames = 0;
  let progressSet = false;
  frame();

  return {
    setProgress(p) {
      progress = clamp01(p);
      progressSet = true;
    },
    setActive(v) {
      active = v;
    },
    setFocus(v) {
      focus = clamp01(v);
    },
    // Turn the viewer by some degrees (keyboard arrows).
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
      composer?.dispose();
      pmrem.dispose();
      envTex?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
