import { defineConfig } from 'vite';

// GitHub Pages serves the site from /<repo>/; the deploy workflow sets PAGES_BASE_PATH.
// Everywhere else (dev server, Netlify) it lives at the root.
export default defineConfig({
  base: process.env.PAGES_BASE_PATH ? `${process.env.PAGES_BASE_PATH.replace(/\/$/, '')}/` : '/',
});
