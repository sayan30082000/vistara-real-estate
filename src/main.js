import { createConstructionScene, STAGES } from './scene.js';
import { createBuildingModel } from './showcase.js';

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Photo mode (?cam=...) renders the bare 3D scene for the stills in public/renders.
if (new URLSearchParams(location.search).has('cam')) document.documentElement.classList.add('shot');

/* ---------- Hero: construction timeline ---------- */

const bounds = [...STAGES.map((s) => s.start), 1];
const N = STAGES.length;

// The rail shows the five stages at equal widths; progress (p) is the scene's own build line.
function pToU(p) {
  for (let k = 0; k < N; k++) {
    if (p <= bounds[k + 1]) return (k + (p - bounds[k]) / (bounds[k + 1] - bounds[k])) / N;
  }
  return 1;
}
function uToP(u) {
  const k = Math.min(N - 1, Math.floor(u * N));
  const f = u * N - k;
  return bounds[k] + f * (bounds[k + 1] - bounds[k]);
}
function stageAt(p) {
  let idx = 0;
  STAGES.forEach((s, k) => {
    if (p >= s.start) idx = k;
  });
  return idx;
}

const hero = document.getElementById('top');
const canvas = document.getElementById('scene');
const copy = document.getElementById('hero-copy');
const finale = document.getElementById('hero-final');
const scrub = document.getElementById('scrub');
const fill = document.getElementById('rail-fill');
const stageList = document.getElementById('stages');
const story = document.getElementById('hero-story');
const storyStep = document.getElementById('story-step');
const storyTitle = document.getElementById('story-title');
const storyText = document.getElementById('story-text');
const root = document.documentElement;

/*
 * What the headline says while you scroll: one fixed headline and paragraph per stage,
 * in the same order as STAGES. It changes only when the build moves into the next stage.
 */
const STORY = [
  { title: 'First, we read the ground.', text: 'Surveyors map every level of the plot and engineers test the soil. Then hoarding goes up, the footprint is pegged out and the dig begins.' },
  { title: 'A raft that carries every floor.', text: 'Reinforcing steel is tied across the whole footprint and checked by an independent engineer. The slab is poured in one go and cured for 28 days.' },
  { title: 'About one floor every nine days.', text: 'The concrete core rises first, with columns and floor slabs following one level at a time. From the third floor up, buyers can walk their own level in a hard hat.' },
  { title: 'Closed in, floor by floor.', text: 'Rendered walls, tiled fins, balconies and the glass corner go on from the bottom up. The crane comes down once the last panel is in.' },
  { title: 'Your keys, on the agreed date.', text: 'Gardens and paths go in, every home is inspected room by room, and you sign off with our site engineer. Then it’s yours.' },
];

// Words come in one after another; the paragraph follows the headline.
const words = (text, start, step) =>
  text
    .split(' ')
    .map((w, i) => `<span class="w" style="--d:${start + i * step}ms">${w}</span>`)
    .join(' ');

let currentBeat = -1;
let beatTimer = 0;
function showBeat(k) {
  currentBeat = k;
  const b = STORY[k];
  const write = () => {
    storyStep.textContent = `Stage ${k + 1} of ${N} · ${STAGES[k].name}`;
    storyTitle.innerHTML = words(b.title, 0, 45);
    storyText.innerHTML = words(b.text, 160, 14);
    story.classList.remove('is-leaving');
  };
  clearTimeout(beatTimer);
  if (reducedMotion || story.classList.contains('is-gone')) {
    write();
    return;
  }
  story.classList.add('is-leaving');
  beatTimer = setTimeout(write, 180);
}

stageList.innerHTML = STAGES.map(
  (s, k) =>
    `<li><button type="button" data-stage="${k}"><span class="stage-n">${k + 1}</span><span class="stage-name">${s.short}</span></button></li>`,
).join('');
const stageButtons = [...stageList.querySelectorAll('button')];

let scene = null;
try {
  scene = createConstructionScene(canvas, { reducedMotion });
} catch (err) {
  // No WebGL: the hero still reads well without the model.
  canvas.remove();
  root.classList.add('no-webgl');
}

/*
 * Scroll drives the build. Of the hero's scroll distance, the first 5% is spent on the bare
 * site with the headline, the last 7% holds on the finished building, and the stages in
 * between get a share of scroll that suits how much happens in each.
 */
const SCROLL_START = 0.05;
const SCROLL_END = 0.93;
const SHARE = [0.14, 0.14, 0.32, 0.22, 0.18]; // site, foundation, structure, facade, handover
const cum = SHARE.reduce((acc, s) => [...acc, acc[acc.length - 1] + s], [0]);
const clamp01 = (x) => Math.min(1, Math.max(0, x));

function pFromV(v) {
  for (let k = 0; k < N; k++) {
    if (v <= cum[k + 1]) return bounds[k] + ((v - cum[k]) / SHARE[k]) * (bounds[k + 1] - bounds[k]);
  }
  return 1;
}
function vFromP(p) {
  for (let k = 0; k < N; k++) {
    if (p <= bounds[k + 1]) return cum[k] + ((p - bounds[k]) / (bounds[k + 1] - bounds[k])) * SHARE[k];
  }
  return 1;
}
function heroScroll() {
  const rect = hero.getBoundingClientRect();
  const range = rect.height - window.innerHeight;
  return range > 0 ? clamp01(-rect.top / range) : 1;
}
function scrollToP(p, smooth) {
  const range = hero.offsetHeight - window.innerHeight;
  const s = SCROLL_START + vFromP(p) * (SCROLL_END - SCROLL_START);
  window.scrollTo({ top: hero.offsetTop + s * range, behavior: smooth && !reducedMotion ? 'smooth' : 'auto' });
}

// ?build=0.4 freezes the hero at that point of the build (handy for screenshots).
const fixedParam = new URLSearchParams(location.search).get('build');
const fixed = fixedParam !== null && !Number.isNaN(Number(fixedParam)) ? clamp01(Number(fixedParam)) : null;

let shown = fixed ?? 0;
let currentStage = -1;
let last = performance.now();

function setGone(el, gone) {
  if (el.classList.contains('is-gone') !== gone) el.classList.toggle('is-gone', gone);
}

function tick(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const s = heroScroll();
  const target = fixed ?? pFromV(clamp01((s - SCROLL_START) / (SCROLL_END - SCROLL_START)));
  // Ease toward the scroll position so the drone glides instead of jumping between wheel ticks.
  shown = reducedMotion ? target : shown + (target - shown) * (1 - Math.exp(-dt * 7));
  if (Math.abs(target - shown) < 0.0004) shown = target;

  const headlineGone = fixed !== null ? fixed > 0.02 : s > 0.025;
  setGone(copy, headlineGone);
  setGone(finale, shown < 0.97);
  setGone(story, !headlineGone || shown >= 0.97);
  scene?.setFocus(headlineGone ? 1 : 0);
  const beat = stageAt(shown);
  if (beat !== currentBeat) showBeat(beat);

  const u = pToU(shown);
  fill.style.width = `${u * 100}%`;
  if (document.activeElement !== scrub) scrub.value = String(Math.round(u * 1000));
  const st = stageAt(shown);
  scrub.setAttribute('aria-valuetext', `${STAGES[st].name}, ${Math.round(shown * 100)}% built`);
  if (st !== currentStage) {
    currentStage = st;
    stageButtons.forEach((b, k) => {
      if (k === st) b.setAttribute('aria-current', 'step');
      else b.removeAttribute('aria-current');
      b.classList.toggle('reached', k <= st);
    });
  }
  root.classList.toggle('dusk', shown > 0.93);
  scene?.setProgress(shown);
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

scrub.addEventListener('input', () => scrollToP(uToP(Number(scrub.value) / 1000), false));
stageButtons.forEach((b, k) =>
  b.addEventListener('click', () => scrollToP(k === N - 1 ? 1 : bounds[k + 1] - 0.002, true)),
);

// Stop rendering the 3D scene once the hero is off screen.
if (scene) {
  new IntersectionObserver(([entry]) => scene.setActive(entry.isIntersecting), { threshold: 0 }).observe(canvas);
}

/* ---------- Nav ---------- */
const nav = document.getElementById('nav');
// Stay transparent over the pinned drone view; turn solid once the page moves past it.
const onScroll = () =>
  nav.classList.toggle('scrolled', window.scrollY > hero.offsetTop + hero.offsetHeight - window.innerHeight - 8);
window.addEventListener('scroll', onScroll, { passive: true });
onScroll();

// Highlight the nav link for the section in view.
const navLinks = [...document.querySelectorAll('.nav-links a')];
const sections = navLinks.map((a) => document.querySelector(a.getAttribute('href')));
function markCurrent() {
  const line = window.innerHeight * 0.35;
  let current = -1;
  sections.forEach((s, k) => {
    if (s && s.getBoundingClientRect().top <= line) current = k;
  });
  // Nothing is current while the hero is pinned, or once the visit form is reached.
  const visit = document.getElementById('visit');
  if (visit.getBoundingClientRect().top <= line) current = -1;
  navLinks.forEach((a, k) => (k === current ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
}
window.addEventListener('scroll', markCurrent, { passive: true });
markCurrent();

/* ---------- Projects ---------- */
/*
 * Each building shows its pictures in this order: real photos first, then 3D renders, then the
 * front elevation drawing. Renders come from the hero's 3D scene (scripts/render-stills.mjs).
 * To add a real photo (see README.md), put it in public/photos/ and add it to that building's `photos`, e.g.
 *   photos: [{ src: '/photos/riverside-street.jpg', alt: 'Riverside from Mill Street', caption: 'Mill Street, June 2025' }],
 */
const projects = [
  {
    name: 'Riverside',
    place: 'Mill Street, by the river path',
    floors: 8,
    bays: 6,
    homes: 32,
    built: 1,
    model: 'penthouse', // 3D model design in src/showcase.js: penthouse, tower or terraced
    stage: 'Completed in June 2025',
    status: 'Sold out. Two resale homes listed by owners.',
    action: null,
    state: 'done',
    photos: [],
    renders: [
      { src: '/renders/riverside-dusk.webp', alt: 'Riverside at dusk with lit windows, seen from Mill Street', caption: 'At dusk, from Mill Street' },
      { src: '/renders/riverside-day.webp', alt: 'Riverside in daylight from the garden side, with the balconies and trees', caption: 'Daylight, from the garden side' },
      { src: '/renders/riverside-detail.webp', alt: 'Close view of the balconies, dark tiled fins and glass corner at dusk', caption: 'Balconies, fins and the glass corner' },
    ],
  },
  {
    name: 'Hillcrest',
    place: '14 Hillcrest Road, opposite the park',
    floors: 12,
    bays: 7,
    homes: 48,
    built: 0.64,
    model: 'tower',
    stage: 'Structure stage, 64% built',
    status: 'Handover in September 2027. 6 homes left.',
    action: { href: '#homes', label: 'See homes at Hillcrest' },
    state: 'building',
    photos: [],
    renders: [
      { src: '/renders/hillcrest-now.webp', alt: 'Hillcrest during the structure stage, concrete frame and tower crane behind site hoarding', caption: 'The structure stage, where the build is now' },
      { src: '/renders/hillcrest-finished.webp', alt: 'Hillcrest finished, twelve floors lit at dusk', caption: 'Finished, as it will look in 2027' },
    ],
  },
  {
    name: 'Orchard Lane',
    place: 'Orchard Lane, next to the primary school',
    floors: 6,
    bays: 5,
    homes: 18,
    built: 0,
    model: 'terraced',
    stage: 'Permits approved, ground breaks in March 2027',
    status: 'Prices published in January. Registered buyers see them first.',
    action: { href: '#visit', label: 'Register interest' },
    state: 'planned',
    photos: [],
    renders: [
      { src: '/renders/orchard-finished.webp', alt: 'Orchard Lane finished, six floors with balconies and a glass corner in daylight', caption: 'Finished, as planned' },
      { src: '/renders/orchard-site.webp', alt: 'The Orchard Lane plot behind hoarding, with the footprint marked out', caption: 'The plot, hoarded and marked out' },
    ],
  },
];

function elevation({ floors, bays, built, state: st }) {
  const bw = 22;
  const fh = 14;
  const pad = 18;
  const w = bays * bw;
  const h = floors * fh;
  const vbW = w + pad * 2 + 40;
  const vbH = h + pad * 2 + 18;
  const gy = pad + h + 8;
  const x0 = pad;
  const builtFloors = st === 'done' ? floors : Math.round(built * floors);
  const glazed = st === 'done' ? floors : Math.max(0, builtFloors - 4);
  let out = `<svg viewBox="0 0 ${vbW} ${vbH}" role="img" aria-label="Front elevation, ${floors} floors" class="elev">`;
  out += `<line x1="0" y1="${gy}" x2="${vbW}" y2="${gy}" class="e-ground"/>`;
  for (let i = 0; i < floors; i++) {
    const y = gy - (i + 1) * fh;
    const cls = i < builtFloors ? 'e-built' : 'e-plan';
    out += `<rect x="${x0}" y="${y}" width="${w}" height="${fh}" class="${cls}"/>`;
    if (i < glazed) {
      for (let b = 0; b < bays; b++) {
        out += `<rect x="${x0 + b * bw + 3}" y="${y + 3}" width="${bw - 6}" height="${fh - 5}" class="e-win"/>`;
      }
    } else if (i < builtFloors) {
      for (let b = 0; b <= bays; b++) {
        out += `<line x1="${x0 + b * bw}" y1="${y}" x2="${x0 + b * bw}" y2="${y + fh}" class="e-col"/>`;
      }
    }
  }
  if (st === 'building') {
    const cx = x0 + w + 22;
    const top = gy - floors * fh - 16;
    out += `<g class="e-crane"><line x1="${cx}" y1="${gy}" x2="${cx}" y2="${top}"/><line x1="${cx - w * 0.75}" y1="${top + 4}" x2="${cx + 14}" y2="${top + 4}"/><line x1="${cx}" y1="${top - 8}" x2="${cx - w * 0.5}" y2="${top + 4}"/><line x1="${cx - w * 0.45}" y1="${top + 4}" x2="${cx - w * 0.45}" y2="${top + 26}"/></g>`;
  }
  out += `<text x="${x0}" y="${pad - 6}" class="e-label">${floors} floors, ${bays} bays</text>`;
  out += '</svg>';
  return out;
}

const TAG = { live: 'Live 3D', photo: 'Photo', render: '3D render', drawing: 'Drawing' };
// Picture paths are written from the site root; this adds the base path (e.g. /vistara-real-estate/ on GitHub Pages).
const asset = (path) => import.meta.env.BASE_URL + path.replace(/^\//, '');
const isShot = document.documentElement.classList.contains('shot');

function views(p) {
  return [
    ...(isShot ? [] : [{ kind: 'live', caption: `${p.name} as a 3D model. Drag to turn it; the slider builds it floor by floor.` }]),
    ...p.photos.map((v) => ({ ...v, kind: 'photo' })),
    ...p.renders.map((v) => ({ ...v, kind: 'render' })),
    { kind: 'drawing', caption: `Front elevation, ${p.floors} floors` },
  ];
}

const pct = (p) => Math.round(p * 100);
function liveBody(p, pi) {
  const poster = p.renders[0];
  return `<img class="live-poster" src="${asset(poster.src)}" alt="${poster.alt}" width="1600" height="1200" loading="lazy" decoding="async" />
    <canvas class="live-canvas" tabindex="0" role="img" aria-label="3D model of ${p.name}, ${p.floors} floors. Drag or use the arrow keys to turn it."></canvas>
    <span class="live-hint" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16"><path d="M4 12h16M4 12l4-4M4 12l4 4M20 12l-4-4M20 12l-4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>Drag to turn</span>
    <div class="live-bar">
      <button type="button" class="live-play" data-play="${pi}"><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M7 4.5v15l12-7.5z" fill="currentColor"/></svg><span>${p.state === 'done' ? 'Replay the build' : 'See it finished'}</span></button>
      <label class="live-scrub" style="--today:${pct(p.built)}%">
        <span class="sr-only">Build progress of ${p.name}</span>
        <input type="range" min="0" max="100" step="1" value="0" data-scrub="${pi}" />
        ${p.state === 'done' ? '' : '<span class="live-today" aria-hidden="true">Today</span>'}
      </label>
      <output class="live-read" data-read="${pi}">Plans only</output>
    </div>`;
}

function viewBody(p, v, pi) {
  if (v.kind === 'live') return liveBody(p, pi);
  if (v.kind === 'drawing') return `<div class="drawing">${elevation(p)}</div>`;
  return `<img src="${asset(v.src)}" alt="${v.alt}" width="1600" height="1200" loading="lazy" decoding="async" />`;
}

function thumbBody(p, v) {
  if (v.kind === 'live')
    return '<span class="thumb-live" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z M12 12l8-4.5 M12 12v9 M12 12L4 7.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>3D</span>';
  if (v.kind === 'drawing') return '<span class="thumb-drawing" aria-hidden="true">Drawing</span>';
  return `<img src="${asset(v.src)}" alt="" width="160" height="120" loading="lazy" decoding="async" />`;
}

const projectList = document.getElementById('project-list');
projectList.innerHTML = projects
  .map((p, pi) => {
    const vs = views(p);
    return `
  <article class="project" data-state="${p.state}">
    <figure class="gallery" data-project="${pi}">
      <div class="view-frame">
        ${vs
          .map(
            (v, i) => `<div class="view" data-kind="${v.kind}"${i ? ' hidden' : ''}>
          ${viewBody(p, v, pi)}
          <span class="view-tag">${TAG[v.kind]}</span>
        </div>`,
          )
          .join('')}
      </div>
      <figcaption class="view-caption">${vs[0].caption}</figcaption>
      <div class="thumbs" role="group" aria-label="Pictures of ${p.name}">
        ${vs
          .map(
            (v, i) => `<button type="button" class="thumb" data-view="${i}" aria-pressed="${i === 0}" aria-label="${TAG[v.kind]}: ${v.caption}">
          ${thumbBody(p, v)}
        </button>`,
          )
          .join('')}
      </div>
    </figure>
    <div class="project-info">
      <p class="project-n" aria-hidden="true">${String(pi + 1).padStart(2, '0')}<span> / ${String(projects.length).padStart(2, '0')}</span></p>
      <h3>${p.name}</h3>
      <p class="place">${p.place}</p>
      <div class="progress" role="img" aria-label="${pct(p.built)}% built">
        <span style="width:${p.built * 100}%"></span>
      </div>
      <p class="stage">${p.stage}</p>
      <dl class="facts">
        <div><dt>Floors</dt><dd>${p.floors}</dd></div>
        <div><dt>Homes</dt><dd>${p.homes}</dd></div>
      </dl>
      <p class="status">${p.status}</p>
      ${p.action ? `<a class="link" href="${p.action.href}">${p.action.label}</a>` : ''}
    </div>
  </article>`;
  })
  .join('');

/*
 * Live 3D: each card shows its building as a scale model on a turntable (src/showcase.js), with
 * its own design and floor count; floors not built yet stand as an outline.
 * It is made when the card comes near the screen and thrown away when it is far, so only one or
 * two run at once. The first time a card is on screen, its building goes up to where it is today.
 */
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const live = projects.map((p, pi) => {
  const gallery = projectList.querySelector(`.gallery[data-project="${pi}"]`);
  return {
    p,
    gallery,
    view: gallery.querySelector('.view[data-kind="live"]'),
    canvas: gallery.querySelector('.live-canvas'),
    scrub: gallery.querySelector('[data-scrub]'),
    read: gallery.querySelector('[data-read]'),
    play: gallery.querySelector('[data-play] span'),
    scene: null,
    seen: false,
    inView: false,
    value: 0, // share of floors built, 0..1
    tween: null,
  };
});

function showValue(c) {
  if (!c.scrub) return;
  c.scrub.value = String(pct(c.value));
  c.scrub.style.setProperty('--fill', `${c.value * 100}%`);
  const floorsUp = Math.floor(c.value * c.p.floors + 1e-6);
  c.read.textContent = c.value >= 0.995 ? 'Finished' : floorsUp ? `${floorsUp} of ${c.p.floors} floors` : 'Plans only';
  if (c.p.state !== 'done') c.play.textContent = c.value >= 0.995 ? 'Back to today' : 'See it finished';
  c.scene?.setProgress(c.value);
}

function buildTo(c, to, from = c.value) {
  if (reducedMotion) {
    c.value = to;
    c.tween = null;
    showValue(c);
    return;
  }
  c.tween = { from, to, t0: performance.now(), dur: 900 + Math.abs(to - from) * 5200 };
  loopCards();
}

let cardsRaf = 0;
function loopCards() {
  if (cardsRaf) return;
  const step = (now) => {
    cardsRaf = 0;
    let busy = false;
    live.forEach((c) => {
      if (!c.tween) return;
      const k = Math.min(1, (now - c.tween.t0) / c.tween.dur);
      c.value = c.tween.from + (c.tween.to - c.tween.from) * easeInOut(k);
      if (k >= 1) c.tween = null;
      else busy = true;
      showValue(c);
    });
    if (busy) cardsRaf = requestAnimationFrame(step);
  };
  cardsRaf = requestAnimationFrame(step);
}

function syncActive(c) {
  c.scene?.setActive(c.inView && !c.view.hidden);
}

function makeScene(c) {
  if (c.scene || !c.canvas) return;
  try {
    const { floors, bays, model: shape, state } = c.p;
    c.scene = createBuildingModel(c.canvas, { floors, bays, shape, state, seed: projects.indexOf(c.p) + 1 }, { reducedMotion });
    c.view.classList.add('is-live');
    showValue(c);
    syncActive(c);
  } catch (err) {
    // No WebGL: the first render stands in, without the controls.
    c.view.classList.add('no-webgl');
    c.canvas.remove();
    c.canvas = null;
  }
}

function dropScene(c) {
  if (!c.scene) return;
  c.scene.dispose();
  c.scene = null;
  c.view.classList.remove('is-live');
  // A canvas whose WebGL context was released can't get a new one, so put in a fresh canvas.
  const fresh = c.canvas.cloneNode(false);
  c.canvas.replaceWith(fresh);
  c.canvas = fresh;
}

if (!isShot) {
  const byGallery = (el) => live.find((c) => c.gallery === el);
  const nearObs = new IntersectionObserver(
    (entries) =>
      entries.forEach((e) => {
        const c = byGallery(e.target);
        if (e.isIntersecting) makeScene(c);
        else dropScene(c);
      }),
    { rootMargin: '500px 0px' },
  );
  const viewObs = new IntersectionObserver(
    (entries) =>
      entries.forEach((e) => {
        const c = byGallery(e.target);
        c.inView = e.isIntersecting;
        if (e.intersectionRatio >= 0.35 && !c.seen) {
          c.seen = true;
          buildTo(c, c.p.built, 0);
        }
        syncActive(c);
      }),
    { threshold: [0, 0.35] },
  );
  live.forEach((c) => {
    nearObs.observe(c.gallery);
    viewObs.observe(c.gallery);
  });
}

projectList.addEventListener('input', (e) => {
  if (!e.target.matches('[data-scrub]')) return;
  const c = live[Number(e.target.dataset.scrub)];
  c.tween = null;
  c.seen = true;
  c.value = Number(e.target.value) / 100;
  showValue(c);
});

projectList.addEventListener('keydown', (e) => {
  if (!e.target.matches('.live-canvas') || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
  e.preventDefault();
  live.find((c) => c.canvas === e.target)?.scene?.turn(e.key === 'ArrowLeft' ? 15 : -15);
});

projectList.addEventListener('click', (e) => {
  const play = e.target.closest('[data-play]');
  if (play) {
    const c = live[Number(play.dataset.play)];
    c.seen = true;
    if (c.p.state === 'done') buildTo(c, 1, 0); // replay from bare ground
    else buildTo(c, c.value >= 0.995 ? c.p.built : 1); // today -> finished -> back to today
    return;
  }
  const btn = e.target.closest('.thumb');
  if (!btn) return;
  const gallery = btn.closest('.gallery');
  const pi = Number(gallery.dataset.project);
  const i = Number(btn.dataset.view);
  gallery.querySelectorAll('.view').forEach((v, k) => (v.hidden = k !== i));
  gallery.querySelectorAll('.thumb').forEach((b, k) => b.setAttribute('aria-pressed', String(k === i)));
  gallery.querySelector('.view-caption').textContent = views(projects[pi])[i].caption;
  syncActive(live[pi]);
});

/* ---------- Homes table ---------- */
const homes = [
  { id: 'H-302', floor: 3, beds: 1, size: 54, outlook: 'Garden', price: 168000, status: 'Available' },
  { id: 'H-305', floor: 3, beds: 2, size: 78, outlook: 'Street', price: 226000, status: 'Reserved' },
  { id: 'H-407', floor: 4, beds: 2, size: 81, outlook: 'Garden', price: 239000, status: 'Available' },
  { id: 'H-501', floor: 5, beds: 3, size: 104, outlook: 'Corner, south and west', price: 312000, status: 'Available' },
  { id: 'H-604', floor: 6, beds: 2, size: 78, outlook: 'Park', price: 244000, status: 'Available' },
  { id: 'H-708', floor: 7, beds: 3, size: 108, outlook: 'Garden', price: 331000, status: 'Reserved' },
  { id: 'H-902', floor: 9, beds: 1, size: 54, outlook: 'Park', price: 181000, status: 'Available' },
  { id: 'H-1201', floor: 12, beds: 3, size: 126, outlook: 'Roof terrace, park', price: 468000, status: 'Available' },
];
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const rows = document.getElementById('home-rows');
const count = document.getElementById('home-count');

function renderHomes(beds) {
  const list = homes.filter((h) => beds === 'all' || h.beds === Number(beds));
  rows.innerHTML = list
    .map(
      (h) => `
    <tr data-status="${h.status.toLowerCase()}">
      <th scope="row" data-label="Home">${h.id}</th>
      <td data-label="Floor">${h.floor}</td>
      <td data-label="Bedrooms">${h.beds}</td>
      <td data-label="Size">${h.size} m²</td>
      <td data-label="Outlook">${h.outlook}</td>
      <td data-label="Price" class="num">${money.format(h.price)}</td>
      <td data-label="Status"><span class="badge">${h.status}</span></td>
      <td class="row-action">${
        h.status === 'Available'
          ? `<a class="link" href="#visit" data-home="${h.id}">Ask to see ${h.id}</a>`
          : ''
      }</td>
    </tr>`,
    )
    .join('');
  const avail = list.filter((h) => h.status === 'Available').length;
  count.textContent = `${avail} of ${list.length} available`;
}
renderHomes('all');

document.querySelectorAll('.filter button').forEach((btn) =>
  btn.addEventListener('click', () => {
    document.querySelectorAll('.filter button').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    renderHomes(btn.dataset.beds);
  }),
);

rows.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-home]');
  if (!a) return;
  document.getElementById('f-project').value = 'Hillcrest';
  const field = document.getElementById('f-home');
  const ids = new Set(field.value.split(',').map((s) => s.trim()).filter(Boolean));
  ids.add(a.dataset.home);
  field.value = [...ids].join(', ');
});

/* ---------- Visit form ---------- */
const form = document.getElementById('visit-form');
const errBox = document.getElementById('form-error');
const done = document.getElementById('form-done');
const dateInput = document.getElementById('f-date');
dateInput.min = new Date().toISOString().slice(0, 10);

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const missing = [];
  if (!form.name.value.trim()) missing.push(['f-name', 'your name']);
  if (!form.phone.value.trim()) missing.push(['f-phone', 'a phone number']);
  if (!form.date.value) missing.push(['f-date', 'a preferred day']);
  form.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'));
  if (missing.length) {
    missing.forEach(([id]) => document.getElementById(id).setAttribute('aria-invalid', 'true'));
    errBox.textContent = `Add ${missing.map((m) => m[1]).join(', ')} so we can confirm your visit.`;
    document.getElementById(missing[0][0]).focus();
    return;
  }
  errBox.textContent = '';
  const day = new Date(form.date.value + 'T12:00').toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
  done.hidden = false;
  done.textContent = `Visit requested for ${day} at ${form.project.value}. We'll call ${form.phone.value.trim()} within one working day to confirm a time.`;
  form.querySelector('button[type="submit"]').textContent = 'Request another visit';
  form.reset();
});

document.getElementById('year').textContent = String(new Date().getFullYear());
