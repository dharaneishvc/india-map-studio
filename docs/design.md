# India Map Studio design

## High-level design

```text
GitHub Pages
  ├─ HTML/CSS/JS bundle ────────────► browser editor
  └─ boundary catalog + GeoJSON ────► boundary navigator

Local Excel / text / JSON ──► table model ──► keyed join ──► SVG renderer
Local GeoJSON ──────────────► custom layer ──────┘             └─► SVG / PNG downloads
```

The editor runs entirely in the browser. It downloads only app assets and boundary layers; it never sends local tables or custom GeoJSON to a server. Session state is in memory and resets when the page reloads. Boundary downloads are partitioned by the current scope to avoid fetching and drawing every small polygon at once. The UI exposes layer vintage and attribution instead of implying that boundaries from different years nest perfectly.

## Low-level design

| Component | Responsibility |
| --- | --- |
| `public/boundaries/catalog.json` | Layer identifiers, provenance and licence metadata, and a lookup from the parent area ID to each GeoJSON file. |
| `src/app.js` | Boundary navigation (including state-wide sub-district/block views merged from district shards), the value grid, file/sheet choice, column mapping, error states, attribution, the Show names toggle and export actions. |
| `src/data.js` | Text decoding, CSV/workbook reading (SheetJS is loaded on demand), table normalization, exact-key join and diagnostics, numeric checks, GeoJSON validation and linear RGB interpolation. |
| `src/map.js` | Fit a Mercator view to the visible polygons, create interactive SVG with a legend and labels, and rasterize SVG for PNG export. Labels sit at the midpoint of the widest interior scanline span. They shrink or wrap to two lines to fit, and never overlap. Areas that can't fit a label get a leader-line callout, so every name appears on maps of up to 120 areas. |

On startup the app loads the catalog and the state/UT map. Selecting a state opens its district shard. Switching to the national district layer lets a table cover all districts without drilling down. Selecting a district opens the first available local layer; the layer menu can switch between sub-districts and CD blocks. These are alternatives grouped by district, not an implied administrative chain. Villages are not bundled; users can import them as a custom layer. Custom layers are independent of the built-in hierarchy.

Each GeoJSON feature has a unique ID within its layer, plus properties that can serve as join keys. Values typed into the Data table are keyed directly by feature ID, so they need no name matching and persist across navigation within the session. For spreadsheets, on **Apply data**, the join indexes the visible boundary keys and the table's keys. Rows with a blank value are skipped. Missing, duplicate, ambiguous and invalid values do not colour a feature. Valid values map linearly between the chosen RGB colours based on the minimum and maximum matched in the current view; a constant dataset uses the midpoint colour. Unmatched polygons stay neutral. Exports include the extent, current title, legend, and data attribution.

Boundary joins in the prepared catalog are for visualization and navigation, not for rollups across vintages or legal boundary determination. Source records and GeoJSON geometry can differ from Census or local administrative records. Check the catalog's vintage and data terms before publishing a map.

## Verification

Unit tests cover number parsing, CSV/TSV/workbook/JSON reading (BOMs, quotes, blank rows, duplicate headers, size limits, text encodings), join normalization, duplicate and invalid inputs, padded IDs, interpolation and invalid polygon imports. Browser tests use the real built-in data to exercise drill-down, Excel sheets and CSV input, a custom GeoJSON import, palette updates, and downloaded SVG/PNG contents. They run on 16 desktop, tablet and phone profiles across Chromium, Chrome, Edge, Firefox and WebKit, and also check responsive layout (no sideways scroll, map-first single column below 900 px), touch drill-down, touch target and text sizes, and keyboard reach. They also check that user text is escaped in the page and in the exported SVG (control characters are removed so the SVG stays well-formed), that stale boundary loads are ignored, and that bad table files report errors.

The layout switches to one column below 900 px. Below 480 px, spacing tightens so the map gets most of the width. On coarse pointers (touch), controls are at least 44 px tall with 16 px text.
