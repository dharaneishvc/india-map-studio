import './style.css';
import { customFeatures, decodeText, featureField, featureName, joinData, jsonTable, numeric, readWorkbook } from './data.js';
import { download, exportMap, renderMap } from './map.js';

const $ = id => document.getElementById(id);
const boundaryBase = new URL('./boundaries/', document.baseURI);
const layerNames = {
  ADM1: 'States and union territories', ADM2: 'Districts', ADM3: 'Sub-districts (taluks / tehsils)', ADM4: 'CD blocks',
};
const fineLayers = ['ADM3', 'ADM4'];
const diagnosticLabels = {
  missingKey: 'Missing keys', duplicate: 'Duplicate table keys', unmatched: 'Not in this view',
  ambiguous: 'Multiple boundaries share this key', invalid: 'Invalid numeric values',
};
const cacheLimit = 12;
const cache = new Map();
// Values typed in the Data panel, keyed by feature ID so they survive navigation.
const typed = new Map();
let catalog;
let scope = { layer: 'ADM1', state: null, district: null };
let features = [];
let districts = [];
let custom;
let states = [];
let workbook;
let table;
let applied;
let map;
let values = new Map();
let activeFeature;
let request = 0;
let dataRequest = 0;
let loading = false;
let entryTimer;

const count = number => number.toLocaleString('en-IN');
const inSentence = layer => layerNames[layer].replace(/^Sub/, 'sub');
const districtOf = feature => feature.properties?.district;
const fullName = feature => districtOf(feature) ? `${featureName(feature)} (${districtOf(feature)})` : featureName(feature);
const byName = (a, b) => featureName(a).localeCompare(featureName(b), 'en');
const byDistrictThenName = (a, b) => (districtOf(a) ?? '').localeCompare(districtOf(b) ?? '', 'en') || byName(a, b);
const stateWideLayer = (next = scope) => Boolean(next.state && !next.district && fineLayers.includes(next.layer));

function message(text, error = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error', error);
}

function options(element, entries, selected) {
  element.replaceChildren(...entries.map(([value, title]) => new Option(title, value)));
  if (entries.some(([value]) => value === selected)) element.value = selected;
}

async function fetchJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Boundary request returned HTTP ${response.status}.`);
  return response.json();
}

function remember(key, value) {
  if (cache.size >= cacheLimit) cache.delete(cache.keys().next().value);
  cache.set(key, value);
  return value;
}

async function getFeatures(path) {
  if (cache.has(path)) return cache.get(path);
  const collection = await fetchJson(new URL(path, boundaryBase));
  if (collection.type !== 'FeatureCollection' || !collection.features?.length) {
    throw new Error('The selected boundary file does not contain any polygons.');
  }
  return remember(path, collection.features);
}

// Sub-district and block files are stored per district; a state-wide view merges them
// and records each area's district so repeated names can be told apart.
async function stateWide(layer, state, list) {
  const key = `${layer}:${state.id}`;
  if (cache.has(key)) return cache.get(key);
  const parts = await Promise.all(list.filter(district => fileFor(layer, state, district)).map(async district => {
    const collection = await fetchJson(new URL(fileFor(layer, state, district), boundaryBase));
    return (collection.features ?? []).map(feature => ({
      ...feature, properties: { ...feature.properties, district: featureName(district) },
    }));
  }));
  const merged = parts.flat();
  return merged.length ? remember(key, merged) : null;
}

function fileFor(layer, state = scope.state, district = scope.district) {
  return catalog?.files[layer]?.[layer === 'ADM1' ? 'india' : layer === 'ADM2' ? state?.id ?? 'india' : district?.id];
}

function layerInfo(id) {
  return catalog?.layers.find(layer => layer.id === id);
}

function navTo(layer, state = null, district = null) {
  return loadScope({ layer, state, district });
}

function finerLayers(state = scope.state, district = scope.district) {
  return fineLayers.filter(layer => fileFor(layer, state, district));
}

function setNavigation() {
  const layers = [];
  if (scope.district) {
    for (const layer of finerLayers()) layers.push([layer, layerNames[layer]]);
  } else if (scope.state) {
    layers.push(['ADM2', layerNames.ADM2]);
    for (const layer of fineLayers) {
      if (districts.some(district => fileFor(layer, scope.state, district))) {
        layers.push([layer, `All ${inSentence(layer)} of ${featureName(scope.state)}`]);
      }
    }
  } else {
    layers.push(['ADM1', layerNames.ADM1]);
    if (fileFor('ADM2', null)) layers.push(['ADM2', 'All districts of India']);
  }
  if (custom) layers.push(['custom', `Your boundaries: ${custom.name}`]);
  options($('layer'), layers, scope.layer);
  options($('state'), [['', 'All India'], ...[...states].sort(byName).map(state => [state.id, featureName(state)])],
    scope.state?.id ?? '');
  options($('district'), scope.state
    ? [['', 'All districts'], ...[...districts].sort(byName).map(district => [district.id, featureName(district)])]
    : [['', 'Choose a state first']], scope.district?.id ?? '');
  $('layer').disabled = loading || layers.length < 2;
  $('state').disabled = loading || !states.length;
  $('district').disabled = loading || !scope.state || !districts.length;
  const nav = $('crumbs');
  nav.replaceChildren();
  function crumb(text, action) {
    if (nav.childNodes.length) {
      const separator = document.createElement('span');
      separator.textContent = '/';
      separator.setAttribute('aria-hidden', 'true');
      nav.append(separator);
    }
    if (action) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = text;
      button.addEventListener('click', action);
      nav.append(button);
    } else {
      const span = document.createElement('span');
      span.textContent = text;
      span.setAttribute('aria-current', 'location');
      nav.append(span);
    }
  }
  crumb('India', scope.layer === 'ADM1' ? null : () => navTo('ADM1'));
  if (scope.state) crumb(featureName(scope.state), scope.layer === 'ADM2' ? null : () => navTo('ADM2', scope.state));
  if (scope.district) crumb(featureName(scope.district), null);
  if (stateWideLayer()) crumb(`All ${inSentence(scope.layer).replace(/ \(.*\)$/, '')}`, null);
  if (!scope.state && scope.layer === 'ADM2') crumb('All districts', null);
  if (scope.layer === 'custom') crumb(custom.name, null);
}

function setProperties() {
  const fields = new Set(['@id']);
  for (const feature of features) {
    for (const [field, value] of Object.entries(feature.properties)) {
      if (field !== '@id' && (typeof value === 'string' || typeof value === 'number')) fields.add(field);
    }
  }
  const preferred = applied && fields.has(applied.property) ? applied.property
    : ['name', 'Name', 'NAME'].find(field => fields.has(field)) ?? '@id';
  options($('property'), [...fields].map(field => [field, field === '@id' ? 'Feature ID' : field]), preferred);
}

async function loadScope(next) {
  const current = ++request;
  loading = true;
  message('Loading boundaries…');
  setNavigation();
  try {
    let loaded;
    let districtList = [];
    if (next.layer === 'custom') {
      loaded = custom.features;
    } else {
      if (next.state) districtList = await getFeatures(fileFor('ADM2', next.state));
      if (stateWideLayer(next)) {
        loaded = await stateWide(next.layer, next.state, districtList);
        // Some UTs have no sub-district or block files; show their districts instead.
        if (!loaded) next = { ...next, layer: 'ADM2' };
      }
      if (!loaded) {
        const path = fileFor(next.layer, next.state, next.district);
        if (!path) throw new Error('This boundary layer is unavailable for the selected area.');
        loaded = await getFeatures(path);
      }
    }
    if (request !== current) return;
    scope = next;
    features = loaded;
    districts = districtList;
    if (scope.layer === 'ADM1') states = features;
    activeFeature = null;
    loading = false;
    setNavigation();
    setProperties();
    renderEntry();
    refresh();
  } catch (error) {
    if (request !== current) return;
    loading = false;
    setNavigation();
    message(`Could not load boundaries: ${error.message}`, true);
  }
}

function metricName() {
  return applied?.grid ? $('value-name').value.trim() || 'Value' : applied?.metric;
}

function showFeature(feature) {
  activeFeature = feature;
  const value = feature ? values.get(feature.id) : undefined;
  $('feature').textContent = feature
    ? `${fullName(feature)} · ${value === undefined ? 'No data value' : `${metricName()}: ${value.toLocaleString('en-IN', { maximumSignificantDigits: 10 })}`}`
    : 'Select an area to see its name and value.';
  for (const path of $('map').querySelectorAll('.selected')) path.classList.remove('selected');
  if (feature) $('map').querySelector(`[data-feature-id="${CSS.escape(feature.id)}"]`)?.classList.add('selected');
}

function chooseFeature(feature) {
  showFeature(feature);
  if (scope.layer === 'ADM1' && fileFor('ADM2', feature)) {
    void navTo('ADM2', feature);
  } else if (scope.layer === 'ADM2') {
    const state = scope.state ?? states.find(state => state.id === feature.properties.parentStateId);
    openDistrict(state ?? null, feature);
  }
}

function openDistrict(state, district) {
  const layers = finerLayers(state, district);
  const next = layers.includes(scope.layer) ? scope.layer : layers[0];
  if (next) void navTo(next, state, district);
  else message(`No finer built-in boundaries for ${featureName(district)}.`);
}

function gridValues() {
  const result = new Map();
  const invalid = [];
  for (const feature of features) {
    const text = typed.get(feature.id);
    if (text === undefined) continue;
    const value = numeric(text);
    if (value === null) invalid.push(featureName(feature));
    else result.set(feature.id, value);
  }
  return { values: result, diagnostics: { invalid } };
}

function renderEntry() {
  const rows = [...features].sort(byDistrictThenName).map(feature => {
    const row = document.createElement('tr');
    const name = document.createElement('th');
    name.scope = 'row';
    name.textContent = featureName(feature);
    if (districtOf(feature)) {
      const district = document.createElement('small');
      district.textContent = districtOf(feature);
      name.append(district);
    }
    const cell = document.createElement('td');
    const input = document.createElement('input');
    input.autocomplete = 'off';
    input.dataset.id = feature.id;
    input.value = typed.get(feature.id) ?? '';
    input.setAttribute('aria-label', `Value for ${fullName(feature)}`);
    markInput(input);
    cell.append(input);
    row.append(name, cell);
    return row;
  });
  $('entry-rows').replaceChildren(...rows);
  updateEntryInfo();
}

function markInput(input) {
  const bad = input.value.trim() !== '' && numeric(input.value) === null;
  input.classList.toggle('invalid', bad);
  if (bad) input.setAttribute('aria-invalid', 'true');
  else input.removeAttribute('aria-invalid');
}

function updateEntryInfo() {
  const filled = features.filter(feature => typed.has(feature.id)).length;
  $('entry-info').textContent = `${count(features.length)} areas listed · ${count(filled)} with values.`
    + (applied && !applied.grid ? ' The map is currently showing your spreadsheet.' : '');
  $('entry-clear').disabled = !typed.size;
}

function setTyped(input) {
  const text = input.value.trim();
  if (text) typed.set(input.dataset.id, text);
  else typed.delete(input.dataset.id);
  markInput(input);
}

function useGrid() {
  applied = { grid: true };
  updateEntryInfo();
  clearTimeout(entryTimer);
  entryTimer = setTimeout(refresh, 150);
}

function setAttribution(info, credit) {
  const attribution = $('attribution');
  attribution.replaceChildren(document.createTextNode(credit));
  for (const [href, text] of [[info?.url, 'Data source'], [info?.licenseUrl, 'Licence']]) {
    if (!href) continue;
    const link = document.createElement('a');
    Object.assign(link, { href, textContent: ` ${text}`, target: '_blank', rel: 'noopener noreferrer' });
    attribution.append(link);
  }
}

function refresh() {
  if (!features.length) return;
  let diagnostics;
  values = new Map();
  if (applied?.grid) {
    ({ values, diagnostics } = gridValues());
  } else if (applied) {
    ({ values, diagnostics } = joinData(features, applied.table, applied.key, applied.value, applied.property));
  }
  const info = layerInfo(scope.layer);
  const title = $('title').value.trim() || (scope.district ? featureName(scope.district) : scope.state
    ? featureName(scope.state) : scope.layer === 'custom' ? custom.name : 'India');
  const subtitle = info ? `${layerNames[scope.layer] ?? info.label} · Boundaries: ${info.year}` : 'User-supplied boundaries';
  const credit = info ? `${info.source} · ${info.license} · Adapted boundaries` : 'Boundary source: user-supplied GeoJSON';
  setAttribution(info, credit);
  map = renderMap($('map'), {
    features, values, title, subtitle, attribution: credit, low: $('low').value, high: $('high').value,
    labels: $('labels').checked, metric: metricName(), onSelect: chooseFeature,
  });
  $('svg').disabled = $('png').disabled = false;
  const issues = Object.entries(diagnostics ?? {}).filter(([, entries]) => entries.length);
  $('diagnostics').hidden = !issues.length;
  $('issues').textContent = issues.map(([type, entries]) =>
    `${diagnosticLabels[type]} (${entries.length}): ${entries.slice(0, 12).join(', ')}${entries.length > 12 ? ', …' : ''}`).join('\n');
  const total = count(features.length);
  if (!applied) message(`${total} areas. Type values in the Data panel, upload a spreadsheet, or try sample values.`);
  else if (applied.grid) {
    message(values.size ? `${count(values.size)} of ${total} areas have values.`
      : `${total} areas. Type values in the Data panel or try sample values.`, Boolean(diagnostics.invalid.length));
  } else message(`${count(values.size)} of ${total} areas matched.`, !values.size);
  showFeature(activeFeature);
}

function setTable(next) {
  table = next;
  const cols = table.headers.map((title, index) => [String(index), title]);
  const key = table.headers.findIndex(header => /^(name|code|id|area|district|state)$/i.test(header));
  const defaultKey = Math.max(0, key);
  const value = table.headers.findIndex(header => /^(value|population|density|rate)$/i.test(header));
  options($('key'), cols, String(defaultKey));
  options($('metric'), cols, String(value >= 0 && value !== defaultKey ? value : defaultKey === 0 ? 1 : 0));
  $('key').disabled = $('metric').disabled = false;
  $('apply').disabled = table.headers.length < 2;
  $('clear').disabled = false;
  $('table-options').hidden = false;
  $('table-info').textContent = `${count(table.rows.length)} data rows ready.`;
}

async function excelTable(payload, text = false) {
  return readWorkbook(await import('xlsx'), payload, text);
}

function workbookTable(next) {
  const first = next.names[0];
  if (!first) throw new Error('The workbook contains no sheets.');
  workbook = next;
  options($('sheet'), next.names.map(name => [name, name]), first);
  $('sheet').disabled = next.names.length < 2;
  try {
    setTable(next.sheet(first));
  } catch (error) {
    $('apply').disabled = true;
    $('clear').disabled = false;
    $('table-options').hidden = false;
    $('table-info').textContent = 'Select another sheet or upload another file.';
    throw error;
  }
}

function applyTable() {
  if (!table || $('key').value === $('metric').value) {
    message('Choose different join and value columns.', true);
    return;
  }
  if (!features.length) {
    message('Load a boundary layer before applying data.', true);
    return;
  }
  applied = {
    table, key: Number($('key').value), value: Number($('metric').value), property: $('property').value,
    metric: table.headers[Number($('metric').value)],
  };
  updateEntryInfo();
  refresh();
}

$('layer').addEventListener('change', event => {
  const layer = event.target.value;
  if (layer === 'ADM1' || layer === 'custom') void navTo(layer);
  else if (layer === 'ADM2') void navTo(layer, scope.state);
  else void navTo(layer, scope.state, scope.district);
});
$('state').addEventListener('change', event => {
  const state = states.find(item => item.id === event.target.value);
  if (state) void navTo(fineLayers.includes(scope.layer) ? scope.layer : 'ADM2', state);
  else void navTo('ADM1');
});
$('district').addEventListener('change', event => {
  const district = districts.find(item => item.id === event.target.value);
  if (district) openDistrict(scope.state, district);
  else void navTo(fineLayers.includes(scope.layer) ? scope.layer : 'ADM2', scope.state);
});
$('entry-rows').addEventListener('input', event => {
  if (!event.target.dataset.id) return;
  setTyped(event.target);
  useGrid();
});
// Pasting a column copied from a spreadsheet fills this row and the rows below it.
$('entry-rows').addEventListener('paste', event => {
  const text = event.clipboardData?.getData('text/plain') ?? '';
  if (!event.target.dataset.id || !/[\r\n]/.test(text.trim())) return;
  event.preventDefault();
  const inputs = [...$('entry-rows').querySelectorAll('input')];
  const start = inputs.indexOf(event.target);
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
  lines.forEach((line, offset) => {
    const input = inputs[start + offset];
    if (!input) return;
    input.value = line.split('\t').at(-1).trim();
    setTyped(input);
  });
  useGrid();
});
$('value-name').addEventListener('input', () => {
  if (applied?.grid) useGrid();
});
$('entry-clear').addEventListener('click', () => {
  typed.clear();
  if (applied?.grid) applied = undefined;
  renderEntry();
  refresh();
});
$('boundary-file').addEventListener('change', async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 30 * 1024 * 1024) throw new Error('GeoJSON must be at most 30 MB.');
    custom = { name: file.name, features: customFeatures(JSON.parse(await file.text())) };
    await navTo('custom');
  } catch (error) {
    message(`Boundary import failed: ${error.message}`, true);
  } finally {
    event.target.value = '';
  }
});
$('data-file').addEventListener('change', async event => {
  const file = event.target.files[0];
  if (!file) return;
  const current = ++dataRequest;
  try {
    if (file.size > 15 * 1024 * 1024) throw new Error('Table files must be at most 15 MB.');
    const ext = file.name.split('.').at(-1).toLowerCase();
    if (ext === 'json') {
      const next = jsonTable(JSON.parse(decodeText(await file.arrayBuffer())));
      if (current !== dataRequest) return;
      workbook = undefined;
      options($('sheet'), []);
      $('sheet').disabled = true;
      setTable(next);
    } else if (['xlsx', 'xls', 'ods', 'csv', 'tsv'].includes(ext)) {
      const text = ext === 'csv' || ext === 'tsv';
      const buffer = await file.arrayBuffer();
      const next = await excelTable(text ? decodeText(buffer) : buffer, text);
      if (current !== dataRequest) return;
      workbookTable(next);
    } else throw new Error('Use XLSX, XLS, ODS, CSV, TSV, or JSON.');
    message(`Loaded ${file.name}. Choose columns and apply data.`);
  } catch (error) {
    if (current === dataRequest) message(`Table import failed: ${error.message}`, true);
  } finally {
    event.target.value = '';
  }
});
$('paste-use').addEventListener('click', async () => {
  const current = ++dataRequest;
  try {
    if ($('paste').value.length > 2_000_000) throw new Error('Pasted tables must be at most 2 million characters.');
    const next = await excelTable($('paste').value, true);
    if (current !== dataRequest) return;
    workbookTable(next);
    message('Pasted table loaded. Choose columns and apply data.');
  } catch (error) {
    if (current === dataRequest) message(`Table import failed: ${error.message}`, true);
  }
});
$('sheet').addEventListener('change', () => {
  try {
    setTable(workbook.sheet($('sheet').value));
    message('Sheet loaded. Choose columns and apply data.');
  } catch (error) {
    $('apply').disabled = true;
    message(`Sheet import failed: ${error.message}`, true);
  }
});
$('apply').addEventListener('click', applyTable);
$('clear').addEventListener('click', () => {
  dataRequest++;
  table = workbook = undefined;
  if (!applied?.grid) applied = undefined;
  for (const id of ['sheet', 'key', 'metric']) options($(id), []);
  for (const id of ['apply', 'clear', 'sheet', 'key', 'metric']) $(id).disabled = true;
  $('table-info').textContent = '';
  $('table-options').hidden = true;
  $('paste').value = '';
  updateEntryInfo();
  refresh();
});
$('sample').addEventListener('click', () => {
  if (!features.length) return;
  [...features].sort(byDistrictThenName).forEach((feature, index) => typed.set(feature.id, String(5 + (index * 37) % 96)));
  if (['', 'Value'].includes($('value-name').value.trim())) $('value-name').value = 'Sample value';
  applied = { grid: true };
  renderEntry();
  refresh();
});
$('template').addEventListener('click', () => {
  if (!features.length) return;
  const field = $('property').value;
  const quote = text => {
    const value = String(text ?? '');
    // Neutralize formula prefixes when opening the CSV in a spreadsheet.
    return `"${(/^[\s]*[=+\-@\t\r\n]/.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`;
  };
  const header = field === '@id' ? 'id' : field;
  const withDistrict = features.some(districtOf);
  const rows = [`${quote(header)},${withDistrict ? '"district",' : ''}value`, ...[...features].sort(byDistrictThenName)
    .map(feature => `${quote(featureField(feature, field))},${withDistrict ? `${quote(districtOf(feature))},` : ''}`)];
  download(new Blob([rows.join('\r\n')], { type: 'text/csv;charset=utf-8' }), 'map-template.csv');
});
$('palette').addEventListener('change', () => {
  if ($('palette').value === 'custom') return;
  const [low, high] = $('palette').value.split(',');
  $('low').value = low;
  $('high').value = high;
  refresh();
});
for (const id of ['low', 'high']) $(id).addEventListener('input', () => {
  $('palette').value = 'custom';
  refresh();
});
$('labels').addEventListener('change', refresh);
$('title').addEventListener('change', refresh);
for (const format of ['svg', 'png']) {
  $(format).addEventListener('click', async () => {
    if (!map) return;
    try {
      const blob = await exportMap(map, format);
      download(blob, `india-map.${format}`);
    } catch (error) {
      message(`Map download failed: ${error.message}`, true);
    }
  });
}

try {
  catalog = await fetchJson(new URL('catalog.json', boundaryBase));
  if (scope.layer === 'custom') setNavigation();
  else await navTo('ADM1');
} catch (error) {
  if (scope.layer !== 'custom') {
    message(`Could not load the boundary catalog: ${error.message} You can still import GeoJSON.`, true);
  }
}
