# Vistara website

Vite + Three.js. `npm run dev -- --port 5196`, `npm run build` (output in `dist/`).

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
(with the dev server running on port 5196).
