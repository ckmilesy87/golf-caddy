# Golf caddy

A phone-friendly golf scorecard, stat tracker, GPS rangefinder and bird's-eye course map with club suggestions.

- `index.html` is the finished app in a single file. GitHub Pages serves it from here.
- `sw.js` lets the app open without signal. It must sit beside `index.html`.
- `source/` holds the code it is built from. The first line of `source/build.mjs` has the build command, which writes `dist/index.html` and `dist/sw.js`.

Rounds, courses and club distances are saved in your own browser and are not uploaded.

Course search and map data © OpenStreetMap contributors.
