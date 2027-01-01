# India Map Studio

A static choropleth editor for GitHub Pages. Load a table, choose what to map, and download a standalone SVG or a 1,800 × 1,480 PNG. No account, backend, API key, or upload service is required.

## Use it

1. In **Choose area**, pick a **State / UT**, then optionally a **District**, and choose what to **Show on map**: states, all districts of India, a state's districts, **all sub-districts (taluks / tehsils) or all CD blocks of a state**, or one district's sub-districts or blocks. You can also click a state and then a district on the map. In a state-wide taluk or block view, the Data table and CSV template show each area's district, because names such as "Not Under Any Cd Block" repeat.
2. In **Data**, type values in the table, which is already filled with the names of every area on the map. The map colours as you type. You can paste a column of numbers copied from Excel into any cell, and it fills downward. Values you type are kept when you move between areas. **Try sample values** fills illustrative numbers, not official statistics.
3. Or use a spreadsheet: upload `.xlsx`, `.xls`, `.ods`, `.csv`, `.tsv`, or a `.json` array of row objects, or paste CSV or tab-separated cells (cells copied from Excel are split on tabs only, so grouped numbers such as `7,21,47,030` stay in one cell). The first populated row must be the header, and header names must be unique; workbook sheets can be selected individually. CSV and TSV files can be UTF-8, UTF-16, or Windows-1252 (older Excel CSV). Choose the join column, the matching boundary field and a numeric value column, then **Apply data**. **Get CSV template** gives the exact area names for the current map.
4. Review diagnostics, choose a linear colour gradient and optional title, and download the map. Untick **Show names** above the map to hide area names. On maps of up to 120 areas every area is named, and areas too small for their name get a short leader line to a label outside them. Crowded maps (all districts of India, state-wide taluks or blocks) name only the areas that have room.

Use a layer's feature ID when names are not unique. Joins ignore case and runs of whitespace but do not guess spelling (a few misspelt built-in district names, such as Hydrabad, are shown corrected and match either spelling), remove leading zeros, or aggregate duplicate rows. Store padded codes as text in spreadsheets. Values are the underlying numeric cells, so an Excel percentage formatted as `12%` is read as `0.12`. Use `12` and label the metric `%` if that is what you want on the legend. Rows with a blank value are treated as no data; text such as `12%` or `n/a` is reported as invalid. Rows for other locations are reported as not in the current view. Tables are limited to 15 MB, 20,000 data rows, and 200 columns.

To map an area not included in the catalog, import a **WGS84 GeoJSON FeatureCollection of Polygon or MultiPolygon features** (up to 30 MB and 10,000 features). This also works for your own town, forest, or constituency boundaries; the app does not currently provide dedicated built-in layers for those. Do not assume that boundary vintages match Census vintages or that the downloadable shapes are authoritative for legal use.

### Built-in boundary coverage

| Layer | Source vintage | Features |
| --- | ---: | ---: |
| States and union territories | 2011 (upstream label) | 36 |
| Districts | 2021 | 735 |
| Sub-districts | 2018 | 6,820 |
| Community development blocks | 2019 | 7,143 |

Villages are not included. To map villages, towns, forests, or constituencies, import your own GeoJSON layer.

See [boundary sources, licences, and coverage limitations](./public/boundaries/README.md). Districts can be mapped nationally or within a state. Finer layers are loaded by district.

## Run locally

`node_modules/` and `dist/` are not stored in the project; the steps below recreate them.

1. Install [Node.js](https://nodejs.org/) 22.12 or newer (LTS recommended). Check with `node --version`.
2. Open a terminal in this folder (the one containing `package.json`).
3. Install dependencies (creates `node_modules/`, about 50 MB):

   ```sh
   npm ci
   ```

4. Start the development server:

   ```sh
   npm run dev
   ```

   Open the printed address, usually <http://localhost:5173/>. Press `Ctrl+C` in the terminal to stop it.

To test the production build locally instead:

```sh
npm run build
npm run preview
```

`npm run build` writes the deployable site to `dist/`; `npm run preview` serves it, usually at <http://localhost:4173/>. Do not open `dist/index.html` by double-clicking it, because browsers block the data requests from `file://` pages.

### Optional checks

```sh
npm test                                        # unit tests
python scripts/prepare-boundaries.py --verify   # boundary data check (Python 3.11+)
npx playwright install chromium firefox webkit  # one-time browser download for end-to-end tests
npm run test:e2e                                # end-to-end tests on every device profile
```

The end-to-end tests cover 16 profiles: desktop Chromium, installed Chrome and Edge (local runs only), Firefox and Safari (WebKit), a 1366 × 768 laptop, a 1920 × 1080 HiDPI screen, iPad portrait and iPad Pro landscape, an Android tablet, and iPhone SE, iPhone 15 Pro Max and an Android phone (Pixel 7), each in portrait and landscape. Besides the map workflows, they check that the layout never scrolls sideways, that the map appears first on narrow screens, that touch taps drill down, that touch controls are at least 40 px tall with 16 px text (so iOS Safari does not zoom), and keyboard reach on desktop. They also check that user text cannot inject HTML into the page or break the exported SVG, that a slow boundary download cannot replace a newer selection, and that bad table files give clear errors. Run one profile with `npx playwright test --project=iphone-se`; list them with `npx playwright test --list`. Set `SCREENSHOT_DIR` to a folder to save a full-page screenshot per profile. Phone and tablet profiles are emulated, so confirm important releases on a real device too.

`node_modules/`, `dist/`, `test-results/`, `playwright-report/`, and `scripts/.prepare-boundaries-cache/` are generated and can be deleted at any time.

## Logo and link previews

`public/logo.svg` is the browser-tab and header logo; `icon-192.png` and `apple-touch-icon.png` are PNG copies for other browsers and phones. `public/og-image.png` (1200x630) is the preview shown when a link is shared on WhatsApp, LinkedIn, X, etc. Preview tags in `index.html` use the absolute address `https://dharaneishvc.github.io/india-map-studio/`; change it if you host elsewhere.

## Deploy

For GitHub Pages, push the project to a repository with a `main` branch. In **Settings → Pages → Build and deployment**, select **GitHub Actions**. The included workflow runs all checks on pull requests and pushes; pushes to `main` also deploy `dist`. It uses relative asset URLs for repository subpaths. To deploy to another static host, serve `dist` over HTTP(S) rather than opening its HTML via `file://`.

See [design and data flow](./docs/design.md) for the high- and low-level designs.
