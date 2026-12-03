# Vistara

**Live site: https://sayan30082000.github.io/vistara-real-estate/**

Website for Vistara, a company that designs, builds and sells mid-rise apartment buildings.
The hero is a 3D drone view: as you scroll, an apartment building goes up from bare ground to
a finished, lit building at dusk, with one headline per construction stage.

## What's on the page

- **Hero:** scroll-driven 3D build in five stages (site preparation, foundation, structure,
  facade, handover), with a timeline you can scrub or click.
- **Our buildings:** a dark showroom of three projects. Each opens on a 3D scale model of that
  building on a turntable (`src/showcase.js`), with its own design: Riverside with brick fins
  and a penthouse, Hillcrest a slim tower with a fin crown, Orchard Lane low with stepped
  terraces. As the card scrolls into view the model builds floor by floor up to where the
  project is today; floors not built yet stand as an outline (amber while building, blue for
  plans). Drag to turn it, use the slider to build it, or press the button to see it finished.
  Renders and a front elevation drawing are in the thumbnails.
- **Homes for sale at Hillcrest:** filterable list with prices and an "Ask to see" link.
- **How buying works:** four steps and the payment schedule.
- **Book a site visit:** form with validation.

Projects, homes, prices, address and phone are placeholders until real details are added.

## Built with

- [Vite](https://vitejs.dev/) 6 and plain JavaScript
- [Three.js](https://threejs.org/) 0.170 for the 3D scene (procedural, no model files)

## Run it locally

```bash
npm install
npm run dev -- --port 5196
```

Then open http://localhost:5196. `npm run build` writes the site to `dist/`.

## Deploying

Every push to `main` runs `.github/workflows/pages.yml`, which builds the site and publishes it
to the `gh-pages` branch. GitHub Pages serves that branch at the live link above. The build uses
the base path `/vistara-real-estate/` there (`PAGES_BASE_PATH` in `vite.config.js`); everywhere
else the site lives at the root.

## Pictures of the buildings

Drop real photos of each building in `public/photos/`, then list them in `src/main.js` under that
building's `photos` (they show before the 3D renders, tagged "Photo"):

```js
photos: [
  { src: '/photos/riverside-street.jpg', alt: 'Riverside from Mill Street', caption: 'Mill Street, June 2025' },
],
```

- Landscape, 4:3 works best (the frame crops to 4:3). About 1600 px wide is plenty.
- Use `.jpg` or `.webp`, ideally under 400 KB each.
- Only photos you own or have rights to publish.

The 3D renders live in `public/renders/` and are made by `node scripts/render-stills.mjs`
(with the dev server running on port 5196). Each render puts that project's own design (the same
one as its 3D model, from `src/showcase.js`) into the hero's street, sky and city.

## Changing the text

- Hero headline per stage: `STORY` in `src/main.js`.
- Stage names on the timeline: `STAGES` in `src/scene.js`.
- Projects and homes: `projects` and `homes` in `src/main.js`. A project's `built` sets how far its
  3D model is built, and `model` picks its design (`penthouse`, `tower` or `terraced`).
