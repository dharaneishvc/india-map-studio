const numberPattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const groupedPattern = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d+)?$/;
const maxRows = 20000;
const maxColumns = 200;
const sizeError = `Tables are limited to ${maxRows.toLocaleString('en-IN')} data rows and ${maxColumns} columns.`;

const blank = value => value === null || value === undefined || (typeof value === 'string' && !value.trim());

export function numeric(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!numberPattern.test(text) && !groupedPattern.test(text)) return null;
  const parsed = Number(text.replaceAll(',', ''));
  return Number.isFinite(parsed) ? parsed : null;
}

export function keyOf(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
}

const nameFields = ['name', 'Name', 'NAME'];

// Built-in geoBoundaries districts whose upstream names are misspelt: feature ID -> [upstream, corrected].
// The corrected name is displayed and exported; joins accept either spelling.
const nameFixes = new Map([
  ['76128533B84676164211579', ['Hydrabad', 'Hyderabad']],
  ['76128533B88669134807148', ['Chengalputtu', 'Chengalpattu']],
  ['76128533B48885555323596', ['Batod', 'Botad']],
  ['76128533B62153454383166', ['Aravali', 'Aravalli']],
  ['76128533B73736605657091', ['Bemetra', 'Bemetara']],
  ['76128533B35465481868600', ['Samli', 'Shamli']],
]);

const nameFix = (feature, field) => {
  const fix = nameFields.includes(field) && nameFixes.get(feature.id);
  return fix && feature.properties[field] === fix[0] ? fix : null;
};

export function featureField(feature, field) {
  if (field === '@id') return feature.id;
  return nameFix(feature, field)?.[1] ?? feature.properties[field];
}

export function featureName(feature) {
  const name = nameFields.map(field => featureField(feature, field))
    .find(value => typeof value === 'number' || (typeof value === 'string' && value.trim()));
  return String(name ?? feature.id);
}

// Decodes an uploaded text table: UTF-8 or UTF-16 with a byte order mark, falling back to
// Windows-1252, which older Excel versions use for "CSV (Comma delimited)".
export function decodeText(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export function fromRows(rows) {
  if (rows.length > maxRows + 1 || rows.some(row => row.length > maxColumns)) throw new Error(sizeError);
  const populated = rows.filter(row => row.some(cell => !blank(cell)));
  if (populated.length < 2) throw new Error('Include a header row and at least one data row.');
  const [first, ...body] = populated;
  const width = body.reduce((most, row) => Math.max(most, row.length), first.length);
  const headers = Array.from({ length: width }, (_, index) => String(first[index] ?? '').trim() || `Column ${index + 1}`);
  const repeated = headers.find((header, index) => headers.indexOf(header) !== index);
  if (repeated !== undefined) throw new Error(`Table headers must be unique; "${repeated}" appears more than once.`);
  return { headers, rows: body };
}

// Reads CSV/TSV text or a workbook with SheetJS, passed in so the app can load it on demand.
// Text containing tabs (e.g. cells copied from Excel) is split on tabs only, so grouped numbers
// like 7,21,47,030 stay in one cell instead of being sniffed as comma-separated.
export function readWorkbook(xlsx, payload, text = false) {
  const options = { type: text ? 'string' : 'array', raw: true, sheetRows: maxRows + 2 };
  if (text && payload.includes('\t')) options.FS = '\t';
  const book = xlsx.read(payload, options);
  return {
    names: book.SheetNames,
    sheet(name) {
      const sheet = book.Sheets[name];
      const range = xlsx.utils.decode_range(sheet['!ref'] ?? 'A1');
      if (range.e.c - range.s.c >= maxColumns || range.e.r - range.s.r > maxRows) throw new Error(sizeError);
      return fromRows(xlsx.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: null, blankrows: false }));
    },
  };
}

export function jsonTable(json) {
  if (!Array.isArray(json) || !json.length || json.some(row => !row || typeof row !== 'object' || Array.isArray(row))) {
    throw new Error('JSON tables must be arrays of row objects.');
  }
  if (json.length > maxRows) throw new Error(sizeError);
  const headers = [...new Set(json.flatMap(Object.keys))];
  if (headers.length > maxColumns) throw new Error(sizeError);
  return fromRows([headers, ...json.map(row => headers.map(header => Object.hasOwn(row, header) ? row[header] : null))]);
}

export function joinData(features, table, keyColumn, valueColumn, property) {
  const targets = new Map();
  const aliases = new Map();
  for (const feature of features) {
    const key = keyOf(featureField(feature, property));
    if (!key) continue;
    if (!targets.has(key)) targets.set(key, []);
    targets.get(key).push(feature.id);
    const fix = nameFix(feature, property);
    if (fix) aliases.set(keyOf(fix[0]), key);
  }
  const rowKey = value => {
    const key = keyOf(value);
    return aliases.get(key) ?? key;
  };
  // Rows with a blank value cell are treated as having no data, like empty cells in the value grid.
  const rows = table.rows.map((row, index) => ({ row, index })).filter(({ row }) => !blank(row[valueColumn]));
  const counts = new Map();
  for (const { row } of rows) {
    const key = rowKey(row[keyColumn]);
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const diagnostics = { missingKey: [], duplicate: [], unmatched: [], ambiguous: [], invalid: [] };
  const values = new Map();
  for (const { row, index } of rows) {
    const rawKey = row[keyColumn];
    const key = rowKey(rawKey);
    const ids = targets.get(key);
    const value = numeric(row[valueColumn]);
    const entry = key ? String(rawKey) : `data row ${index + 1}`;
    if (!key) diagnostics.missingKey.push(entry);
    else if (counts.get(key) > 1) diagnostics.duplicate.push(entry);
    else if (!ids) diagnostics.unmatched.push(entry);
    else if (ids.length > 1) diagnostics.ambiguous.push(entry);
    else if (value === null) diagnostics.invalid.push(entry);
    else values.set(ids[0], value);
  }
  return { values, diagnostics };
}

export function linearColor(value, min, max, low, high) {
  const span = max - min;
  const t = min === max ? 0.5 : Math.max(0, Math.min(1, Number.isFinite(span)
    ? (value - min) / span : (value / 2 - min / 2) / (max / 2 - min / 2)));
  return `#${[1, 3, 5].map(index => {
    const a = parseInt(low.slice(index, index + 2), 16);
    const b = parseInt(high.slice(index, index + 2), 16);
    return Math.round(a + (b - a) * t).toString(16).padStart(2, '0');
  }).join('')}`;
}

const validPosition = pair => Array.isArray(pair) && Number.isFinite(pair[0]) && Number.isFinite(pair[1])
  && Math.abs(pair[0]) <= 180 && Math.abs(pair[1]) <= 90;
const validRing = ring => Array.isArray(ring) && ring.length >= 4 && ring.every(validPosition)
  && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1];
const validPolygon = polygon => Array.isArray(polygon) && polygon.length > 0 && polygon.every(validRing);

export function customFeatures(document) {
  if (document?.type !== 'FeatureCollection' || !Array.isArray(document.features) || !document.features.length) {
    throw new Error('Use a non-empty GeoJSON FeatureCollection.');
  }
  if (document.features.length > 10000) throw new Error('Limit custom layers to 10,000 features; split large files by area.');
  const ids = new Set();
  return document.features.map((feature, index) => {
    const geometry = feature?.geometry;
    const polygons = geometry?.type === 'Polygon' ? [geometry.coordinates]
      : geometry?.type === 'MultiPolygon' ? geometry.coordinates : null;
    if (feature?.type !== 'Feature' || !Array.isArray(polygons) || !polygons.length || !polygons.every(validPolygon)) {
      throw new Error(`Feature ${index + 1} must contain a valid WGS84 Polygon or MultiPolygon.`);
    }
    if (feature.id != null && typeof feature.id !== 'string' && typeof feature.id !== 'number') {
      throw new Error(`Feature ${index + 1} has an invalid ID; use a string or number.`);
    }
    const id = String(feature.id ?? `feature-${index + 1}`);
    if (ids.has(id)) throw new Error(`Duplicate boundary ID: ${id}`);
    ids.add(id);
    const { properties } = feature;
    if (properties != null && (typeof properties !== 'object' || Array.isArray(properties))) {
      throw new Error(`Feature ${index + 1} has invalid properties.`);
    }
    return { ...feature, properties: properties ?? {}, id };
  });
}
