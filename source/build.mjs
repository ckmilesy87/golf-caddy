// Build: npm i react@18.3.1 react-dom@18.3.1 leaflet@1.9.4 esbuild && node build.mjs
import { readFileSync as r, writeFileSync, mkdirSync, copyFileSync } from 'fs';
import { transformSync } from 'esbuild';
const js = transformSync(['logic.js', 'maps.js', 'app.jsx', 'map.jsx', 'main.jsx'].map(f => r('src/' + f, 'utf8')).join('\n'), { loader: 'jsx', target: 'es2020' }).code;
const safe = s => s.replace(/<\/script/gi, '<\\/script');
mkdirSync('dist', { recursive: true });
writeFileSync('dist/index.html', `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Golf caddy</title>
<meta name="claude:search" content="A mobile golf scorecard, stat tracker, GPS rangefinder and bird's-eye course map with club suggestions. The player sets up a course, logs score, putts, fairways and greens hole by hole, then sees a scorecard, performance stats and a WHS score differential, and copies a round report. Dark with emerald accents and large buttons. Also known as a golf GPS or caddie app, like 18Birdies.">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#04120c"><meta name="mobile-web-app-capable" content="yes">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%2304120c'/%3E%3Cpath d='M11 27V5l13 5.500-13 5.500' fill='%231fe08a' stroke='%231fe08a' stroke-width='2'/%3E%3C/svg%3E">
<style>
${r('node_modules/leaflet/dist/leaflet.css', 'utf8').replace(/url\([^)]*\.png\)/g, 'none')}
${r('src/style.css', 'utf8')}</style></head><body><div id="root"></div>
<script>${safe(r('node_modules/react/umd/react.production.min.js', 'utf8'))}</script>
<script>${safe(r('node_modules/react-dom/umd/react-dom.production.min.js', 'utf8'))}</script>
<script>${safe(r('node_modules/leaflet/dist/leaflet.js', 'utf8').replace(/\n?\/\/# sourceMappingURL.*/, ''))}</script>
<script>
{
${safe(js)}}
</script></body></html>
`);
copyFileSync('src/sw.js', 'dist/sw.js');
