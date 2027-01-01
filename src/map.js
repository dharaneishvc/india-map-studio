import { geoPath, geoTransform } from 'd3-geo';
import { featureName, linearColor } from './data.js';

const ns = 'http://www.w3.org/2000/svg';
const number = new Intl.NumberFormat('en-IN', { maximumSignificantDigits: 6 });
const empty = '#d7e1e3';
const width = 900;
const height = 740;

// Characters that XML 1.0 forbids (control codes, lone surrogates) would make the exported SVG unreadable.
const xmlSafe = value => String(value).replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '');
const clip = (text, length) => {
  const chars = Array.from(text);
  return chars.length > length ? `${chars.slice(0, length - 1).join('')}…` : text;
};

function add(parent, tag, attrs = {}, text) {
  const element = document.createElementNS(ns, tag);
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, xmlSafe(value));
  if (text !== undefined) element.textContent = xmlSafe(text);
  parent.append(element);
  return element;
}

function projection(features) {
  const raw = geoPath(geoTransform({
    point(x, y) {
      this.stream.point(x, mercatorY(y));
    },
  })).digits(6);
  const collection = { type: 'FeatureCollection', features };
  const [[left, top], [right, bottom]] = raw.bounds(collection);
  const scale = Math.min(804 / Math.max(right - left, 1e-8), 518 / Math.max(bottom - top, 1e-8));
  const x = (width - (right - left) * scale) / 2 - left * scale;
  const y = 91 + (518 - (bottom - top) * scale) / 2 - top * scale;
  return { raw, scale, x, y };
}

function mercatorY(latitude) {
  const radians = Math.max(-85, Math.min(85, latitude)) * Math.PI / 180;
  return -Math.log(Math.tan(Math.PI / 4 + radians / 2)) * 180 / Math.PI;
}

const charWidth = 0.56;
const readableSize = 7;
const maxSize = 11;
const maxCallouts = 120;
const mapBox = { left: 6, top: 80, right: width - 6, bottom: 630 };

// Candidate label anchors: midpoints of the widest interior spans on several horizontal scanlines.
function labelCandidates(feature, project) {
  const polygons = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
  let best;
  for (const polygon of polygons) {
    const rings = polygon.map(ring => ring.map(project));
    let area = 0;
    const outer = rings[0];
    for (let i = 0, j = outer.length - 1; i < outer.length; j = i++) {
      area += (outer[j][0] - outer[i][0]) * (outer[j][1] + outer[i][1]);
    }
    area = Math.abs(area / 2);
    if (!best || area > best.area) best = { rings, area };
  }
  if (!best) return { candidates: [], area: 0 };
  const box = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
  for (const [px, py] of best.rings[0]) {
    box.left = Math.min(box.left, px);
    box.right = Math.max(box.right, px);
    box.top = Math.min(box.top, py);
    box.bottom = Math.max(box.bottom, py);
  }
  const candidates = [];
  for (const t of [0.5, 0.38, 0.62, 0.26, 0.74, 0.14, 0.86]) {
    const lineY = box.top + (box.bottom - box.top) * t;
    const cuts = [];
    for (const ring of best.rings) {
      for (let i = 1; i < ring.length; i++) {
        const [x0, y0] = ring[i - 1];
        const [x1, y1] = ring[i];
        if ((y0 > lineY) !== (y1 > lineY)) cuts.push(x0 + (lineY - y0) * (x1 - x0) / (y1 - y0));
      }
    }
    cuts.sort((a, b) => a - b);
    for (let i = 0; i + 1 < cuts.length; i += 2) {
      const span = cuts[i + 1] - cuts[i];
      candidates.push({ x: (cuts[i] + cuts[i + 1]) / 2, y: lineY, span, rank: span * (1 - 0.35 * Math.abs(t - 0.5)) });
    }
  }
  candidates.sort((a, b) => b.rank - a.rank);
  return { candidates: candidates.slice(0, 8), area: best.area };
}

function splitName(name) {
  const words = name.split(' ');
  if (words.length < 2) return [name];
  let bestSplit = [name];
  let bestWidth = Infinity;
  for (let i = 1; i < words.length; i++) {
    const lines = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
    const longest = Math.max(...lines.map(line => line.length));
    if (longest < bestWidth) {
      bestWidth = longest;
      bestSplit = lines;
    }
  }
  return bestSplit;
}

function labelLayout(name, span) {
  const options = [[name], splitName(name)].filter((lines, index) => index === 0 || lines.length > 1);
  let chosen;
  for (const lines of options) {
    const chars = Math.max(...lines.map(line => line.length));
    // Haloed labels may run slightly past a narrow area's border and stay readable.
    const size = Math.min(maxSize, (span * 1.12) / (chars * charWidth));
    if (!chosen || size > chosen.size + 0.4) chosen = { lines, size };
  }
  return chosen;
}

function labelBox(x, y, lines, size) {
  const w = Math.max(...lines.map(line => line.length)) * size * charWidth + 3;
  const h = lines.length * size * 1.12 + 2;
  return { left: x - w / 2, right: x + w / 2, top: y - h / 2, bottom: y + h / 2 };
}

function overlaps(a, b) {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

function inside(box) {
  return box.left >= mapBox.left && box.right <= mapBox.right && box.top >= mapBox.top && box.bottom <= mapBox.bottom;
}

function placeLabels(features, { scale, x, y }, allowCallouts) {
  // Very dense maps (all districts of India) use tiny labels that remain legible in zoomed exports.
  const minSize = allowCallouts ? readableSize : 3.5;
  const project = ([lon, lat]) => [x + lon * scale, y + mercatorY(lat) * scale];
  const items = features.map(feature => ({ name: featureName(feature), ...labelCandidates(feature, project) }))
    .filter(item => item.candidates.length)
    .sort((a, b) => b.area - a.area);
  const occupied = [];
  const placed = [];
  const free = box => inside(box) && !occupied.some(other => overlaps(box, other));
  const accept = (x0, y0, lines, size, leader) => {
    occupied.push(labelBox(x0, y0, lines, size));
    placed.push({ x: x0, y: y0, lines, size, leader });
  };
  const pending = [];
  for (const item of items) {
    let done = false;
    for (const candidate of item.candidates) {
      const layout = labelLayout(item.name, candidate.span);
      if (layout.size < minSize) continue;
      for (const size of [layout.size, Math.max(minSize, layout.size * 0.8)]) {
        if (free(labelBox(candidate.x, candidate.y, layout.lines, size))) {
          accept(candidate.x, candidate.y, layout.lines, size);
          done = true;
          break;
        }
      }
      if (done) break;
    }
    if (!done) pending.push(item);
  }
  // Areas too small or crowded for an inside label get a small callout just outside them.
  const directions = Array.from({ length: 16 }, (_, i) => [Math.cos(i * Math.PI / 8), Math.sin(i * Math.PI / 8)]);
  for (const item of allowCallouts ? pending : []) {
    const anchor = item.candidates[0];
    const lines = item.name.length > 18 ? splitName(item.name) : [item.name];
    let done = false;
    search: for (const size of [8, readableSize]) {
      const probe = labelBox(0, 0, lines, size);
      const halfW = (probe.right - probe.left) / 2;
      const halfH = (probe.bottom - probe.top) / 2;
      for (const distance of [10, 18, 28, 40, 55, 75, 100, 130]) {
        for (const [dx, dy] of directions) {
          const lx = anchor.x + dx * (distance + halfW);
          const ly = anchor.y + dy * (distance * 0.7 + halfH);
          const box = labelBox(lx, ly, lines, size);
          if (!free(box)) continue;
          const edgeX = Math.max(box.left, Math.min(anchor.x, box.right));
          const edgeY = Math.max(box.top, Math.min(anchor.y, box.bottom));
          accept(lx, ly, lines, size, { x1: anchor.x, y1: anchor.y, x2: edgeX, y2: edgeY });
          done = true;
          break search;
        }
      }
    }
    // Never drop a name: as a last resort, label in place even if it touches another label.
    if (!done) accept(anchor.x, anchor.y, lines, readableSize);
  }
  return placed;
}

export function renderMap(container, {
  features, values, title, subtitle, attribution, low, high, labels, metric, onSelect,
}) {
  const svg = document.createElementNS(ns, 'svg');
  const heading = clip(title, 90);
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('font-family', 'system-ui, sans-serif');
  svg.setAttribute('aria-label', xmlSafe(heading));
  add(svg, 'rect', { width, height, fill: '#f4f8f8' });
  add(svg, 'text', {
    x: 27, y: 41, 'font-size': 23, 'font-weight': 700, fill: '#102f34',
    ...(heading.length > 68 ? { textLength: 846, lengthAdjust: 'spacingAndGlyphs' } : {}),
  }, heading);
  add(svg, 'text', { x: 28, y: 66, 'font-size': 13, fill: '#43666b' }, subtitle);
  let min = Infinity;
  let max = -Infinity;
  for (const value of values.values()) {
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  const { raw, scale, x, y } = projection(features);
  const shapes = add(svg, 'g', { transform: `translate(${x} ${y}) scale(${scale})` });
  for (const feature of features) {
    const name = featureName(feature);
    const value = values.get(feature.id);
    const label = value === undefined ? name : `${name}: ${number.format(value)}`;
    const path = add(shapes, 'path', {
      d: raw(feature), fill: value === undefined ? empty : linearColor(value, min, max, low, high),
      'fill-rule': 'evenodd', stroke: '#527278', 'stroke-width': 0.65,
      'vector-effect': 'non-scaling-stroke', class: 'region', 'aria-label': label,
      'data-feature-id': feature.id,
    });
    add(path, 'title', {}, label);
    path.addEventListener('click', () => onSelect(feature));
  }
  if (labels) {
    const labelGroup = add(svg, 'g', { 'pointer-events': 'none', 'aria-hidden': 'true' });
    for (const label of placeLabels(features, { scale, x, y }, features.length <= maxCallouts)) {
      if (label.leader) {
        add(labelGroup, 'line', {
          ...label.leader, stroke: '#102f34', 'stroke-width': 0.7, 'stroke-linecap': 'round',
        });
        add(labelGroup, 'circle', { cx: label.leader.x1, cy: label.leader.y1, r: 1.4, fill: '#102f34' });
      }
      const text = add(labelGroup, 'text', {
        x: label.x, y: label.y - (label.lines.length - 1) * label.size * 0.56,
        'text-anchor': 'middle', 'dominant-baseline': 'central',
        'font-size': label.size.toFixed(1), fill: '#102f34',
        stroke: '#ffffff', 'stroke-width': 2.5, 'stroke-linejoin': 'round', 'paint-order': 'stroke',
      });
      label.lines.forEach((line, index) => {
        add(text, 'tspan', { x: label.x, ...(index ? { dy: '1.12em' } : {}) }, line);
      });
    }
  }
  if (values.size) {
    add(svg, 'text', { x: 28, y: 643, 'font-size': 13, 'font-weight': 700, fill: '#102f34' },
      clip(metric, 105));
    const defs = add(svg, 'defs');
    const gradient = add(defs, 'linearGradient', { id: 'data-legend', 'color-interpolation': 'sRGB' });
    add(gradient, 'stop', { offset: '0%', 'stop-color': low });
    add(gradient, 'stop', { offset: '100%', 'stop-color': high });
    add(svg, 'rect', {
      x: 28, y: 652, width: 290, height: 13, rx: 3,
      fill: min === max ? linearColor(min, min, max, low, high) : 'url(#data-legend)',
    });
    add(svg, 'text', { x: 28, y: 684, 'font-size': 12, fill: '#43666b' }, number.format(min));
    if (min !== max) add(svg, 'text', { x: 318, y: 684, 'text-anchor': 'end', 'font-size': 12, fill: '#43666b' }, number.format(max));
  }
  if (features.length > values.size) {
    add(svg, 'rect', { x: 344, y: 652, width: 13, height: 13, rx: 2, fill: empty, stroke: '#527278' });
    add(svg, 'text', { x: 364, y: 663, 'font-size': 12, fill: '#43666b' }, 'No data');
  }
  add(svg, 'text', { x: 28, y: 719, 'font-size': 10, fill: '#43666b' }, attribution);
  container.replaceChildren(svg);
  return svg;
}

export function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportMap(svg, format) {
  const copy = svg.cloneNode(true);
  copy.setAttribute('width', width);
  copy.setAttribute('height', height);
  const vector = new Blob([new XMLSerializer().serializeToString(copy)], { type: 'image/svg+xml;charset=utf-8' });
  if (format === 'svg') return vector;
  const url = URL.createObjectURL(vector);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = width * 2;
    canvas.height = height * 2;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('PNG rendering is not available in this browser.');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw new Error('Could not encode the map as PNG.');
    return png;
  } finally {
    URL.revokeObjectURL(url);
  }
}
