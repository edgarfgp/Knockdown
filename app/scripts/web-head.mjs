// Adds what `expo export` (single output) leaves out of index.html: description, theme colour, home-screen icon.
import { readFileSync, writeFileSync } from 'node:fs';
const base = '/Knockdown';
const tags = `
    <meta name="description" content="Ecuador's court, BIESS and CFN property auctions in one place: deals ranked, max bids calculated, a guided plan to bid." />
    <meta name="theme-color" content="#F3EFE6" />
    <meta name="apple-mobile-web-app-title" content="Knockdown" />
    <link rel="apple-touch-icon" href="${base}/apple-touch-icon.png" />
    <link rel="manifest" href="${base}/manifest.webmanifest" />`;
const f = 'dist/index.html';
const html = readFileSync(f, 'utf8');
if (!html.includes('apple-touch-icon')) writeFileSync(f, html.replace('</head>', `${tags}\n  </head>`));
writeFileSync('dist/manifest.webmanifest', JSON.stringify({
  name: 'Knockdown', short_name: 'Knockdown', start_url: `${base}/`, scope: `${base}/`, display: 'standalone',
  background_color: '#F3EFE6', theme_color: '#F3EFE6',
  icons: [{ src: `${base}/icon-512.png`, sizes: '512x512', type: 'image/png' }, { src: `${base}/apple-touch-icon.png`, sizes: '180x180', type: 'image/png' }],
}));
