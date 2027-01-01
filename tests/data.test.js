import assert from 'node:assert/strict';
import test from 'node:test';
import * as xlsx from 'xlsx';
import {
  customFeatures, decodeText, featureField, featureName, fromRows, joinData, jsonTable, linearColor, numeric, readWorkbook,
} from '../src/data.js';

test('joins normalized names without silently matching duplicates, missing keys, or invalid values', () => {
  const features = ['Tamil Nadu', 'Kerala', 'Salem', 'Salem', 'Goa', 'Assam'].map((name, id) => ({
    id: String(id), properties: { name },
  }));
  const source = fromRows([
    ['name', 'value'], [' Tamil   NADU ', '1,23,456.25'], ['Kerala', 0], ['Salem', 3],
    ['Goa', 4], ['goa', 5], ['Assam', 'n/a'], ['Other', 6], ['', 8],
  ]);
  const { values, diagnostics } = joinData(features, source, 0, 1, 'name');
  assert.deepEqual([...values], [['0', 123456.25], ['1', 0]]);
  assert.deepEqual(diagnostics, {
    missingKey: ['data row 8'], duplicate: ['Goa', 'goa'], unmatched: ['Other'], ambiguous: ['Salem'], invalid: ['Assam'],
  });
});

test('code joins preserve leading zeros and keep invalid readings out of the scale', () => {
  const source = jsonTable([{ id: '001', value: -12.5 }, { id: '1', value: '' }]);
  const features = [{ id: '001', properties: {} }, { id: '1', properties: {} }];
  assert.deepEqual([...joinData(features, source, 0, 1, '@id').values], [['001', -12.5]]);
  assert.equal(numeric('1,2'), null);
  assert.equal(numeric('0x12'), null);
  assert.equal(numeric(Infinity), null);
});

test('linear palette has exact endpoints, proportional channels, and handles constant data', () => {
  const color = value => linearColor(value, -10, 10, '#ffffff', '#000000');
  assert.equal(color(-10), '#ffffff');
  assert.equal(color(-5), '#bfbfbf');
  assert.equal(color(0), '#808080');
  assert.equal(color(10), '#000000');
  assert.equal(linearColor(5, 5, 5, '#e0e0e0', '#202020'), '#808080');
  assert.equal(linearColor(0, -1e308, 1e308, '#ffffff', '#000000'), '#808080');
});

test('custom polygon imports normalize IDs and reject duplicate or malformed geometries', () => {
  const feature = {
    type: 'Feature', id: 17, properties: { name: 'Example' },
    geometry: { type: 'Polygon', coordinates: [[[78, 10], [79, 10], [79, 11], [78, 10]]] },
  };
  const wrap = (...features) => ({ type: 'FeatureCollection', features });
  assert.equal(customFeatures(wrap(feature))[0].id, '17');
  assert.throws(() => customFeatures(wrap(feature, feature)), /Duplicate boundary ID/);
  assert.throws(() => customFeatures(wrap({
    ...feature, geometry: { type: 'Polygon', coordinates: [[[78, 10], [79, 10], [79, 11], [0, 0]]] },
  })), /valid WGS84 Polygon/);
});

test('numbers accept plain, signed, exponent and grouped forms only', () => {
  for (const [text, value] of [[' -1,234.5 ', -1234.5], ['+.5', 0.5], ['1,23,456', 123456], ['12,34,567', 1234567],
    ['-0', -0], ['1e3', 1000], [7, 7], ['007', 7]]) assert.equal(numeric(text), value, text);
  for (const text of ['', ' ', '12%', '1 234', 'NaN', 'Infinity', '-Infinity', '1e400', '1,2345', '1..2', '−5', true, null, NaN]) {
    assert.equal(numeric(text), null, String(text));
  }
});

test('tables need a header and data, skip blank rows, and name repeated headers', () => {
  assert.throws(() => fromRows([]), /header row and at least one data row/);
  assert.throws(() => fromRows([['name', 'value'], [null, '  ']]), /header row and at least one data row/);
  assert.throws(() => fromRows([['x', 'x'], [1, 2]]), /"x" appears more than once/);
  assert.throws(() => fromRows(Array.from({ length: 20002 }, () => ['a'])), /20,000 data rows/);
  assert.throws(() => fromRows([Array(201).fill('a'), [1]]), /200 columns/);
  const table = fromRows([[], ['\uFEFFname', null], ['', ' '], ['Goa', 1, 'extra']]);
  assert.deepEqual(table.headers, ['name', 'Column 2', 'Column 3']);
  assert.deepEqual(table.rows, [['Goa', 1, 'extra']]);
});

test('reads CSV and TSV text with quotes, BOMs, padded codes and unicode names', () => {
  const csv = readWorkbook(xlsx, '\uFEFFcode,name,value\n"007","Puducherry, UT","1,234"\n,,\n"010","Multi\nline",-2\n099,Mysūru,', true);
  assert.deepEqual(csv.sheet(csv.names[0]), {
    headers: ['code', 'name', 'value'],
    rows: [['007', 'Puducherry, UT', '1,234'], ['010', 'Multi\nline', '-2'], ['099', 'Mysūru', null]],
  });
  const tsv = readWorkbook(xlsx, 'name\tvalue\nGoa\t5', true);
  assert.deepEqual(tsv.sheet(tsv.names[0]).rows, [['Goa', '5']]);
  const excel = readWorkbook(xlsx, 'State\tPopulation\r\nTamil Nadu\t7,21,47,030\r\n"Multi\nline"\t72,147,030\r\n', true);
  const pasted = excel.sheet(excel.names[0]);
  assert.deepEqual(pasted, {
    headers: ['State', 'Population'], rows: [['Tamil Nadu', '7,21,47,030'], ['Multi\nline', '72,147,030']],
  });
  assert.deepEqual(pasted.rows.map(row => numeric(row[1])), [72147030, 72147030]);
  for (const text of ['', '\n\n', 'name,value']) {
    const book = readWorkbook(xlsx, text, true);
    assert.throws(() => book.sheet(book.names[0]), /header row and at least one data row/);
  }
});

test('reads workbook sheets and rejects sheets beyond the size limits', () => {
  const book = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet([['name', 'value'], ['Goa', 3]]), 'Small');
  xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet([Array(201).fill('h'), Array(201).fill(1)]), 'Wide');
  xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet(Array.from({ length: 20002 }, (_, i) => [i])), 'Long');
  const workbook = readWorkbook(xlsx, xlsx.write(book, { bookType: 'xlsx', type: 'array' }));
  assert.deepEqual(workbook.names, ['Small', 'Wide', 'Long']);
  assert.deepEqual(workbook.sheet('Small').rows, [['Goa', 3]]);
  assert.throws(() => workbook.sheet('Wide'), /200 columns/);
  assert.throws(() => workbook.sheet('Long'), /20,000 data rows/);
});

test('decodes UTF-8, UTF-16 and Windows-1252 text files', () => {
  const utf8 = new TextEncoder().encode('\uFEFFname\nMysūru');
  assert.equal(decodeText(utf8.buffer), 'name\nMysūru');
  assert.equal(decodeText(new Uint8Array([0xff, 0xfe, 0x47, 0, 0xe9, 0]).buffer), 'Gé');
  assert.equal(decodeText(new Uint8Array([0xfe, 0xff, 0, 0x47, 0, 0xe9]).buffer), 'Gé');
  assert.equal(decodeText(new Uint8Array([0x4d, 0xe9, 0x96]).buffer), 'Mé–');
});

test('JSON tables must be non-empty arrays of objects', () => {
  for (const json of [{}, [], [1], [[1, 2]], [null], 'text']) assert.throws(() => jsonTable(json), /arrays of row objects/);
  assert.throws(() => jsonTable(Array.from({ length: 20001 }, () => ({ a: 1 }))), /20,000 data rows/);
  assert.deepEqual(jsonTable([{ name: 'Goa' }, { value: 2 }]), { headers: ['name', 'value'], rows: [['Goa', null], [null, 2]] });
});

test('joins skip blank values, normalize width variants, and keep diacritics distinct', () => {
  const features = ['Kerala', 'Mysūru', 'Goa'].map((name, id) => ({ id: String(id), properties: { name } }));
  const source = fromRows([['name', 'value'], ['ＫＥＲＡＬＡ', '4'], ['Mysuru', '2'], ['Goa', ''], ['Goa', 3], ['Goa', null]]);
  const { values, diagnostics } = joinData(features, source, 0, 1, 'name');
  assert.deepEqual([...values], [['0', 4], ['2', 3]]);
  assert.deepEqual(diagnostics, { missingKey: [], duplicate: [], unmatched: ['Mysuru'], ambiguous: [], invalid: [] });
});

test('misspelt built-in district names display corrected and join with either spelling', () => {
  const hyderabad = { id: '76128533B84676164211579', properties: { name: 'Hydrabad' } };
  const features = [hyderabad, { id: 'x', properties: { name: 'Hydrabad' } }, { id: 'y', properties: { name: 'Nalgonda' } }];
  assert.equal(featureName(hyderabad), 'Hyderabad');
  assert.equal(featureField(hyderabad, 'name'), 'Hyderabad');
  assert.equal(featureName(features[1]), 'Hydrabad');
  for (const spelling of ['Hyderabad', 'HYDRABAD']) {
    const { values } = joinData([hyderabad, features[2]], fromRows([['name', 'value'], [spelling, 5]]), 0, 1, 'name');
    assert.deepEqual([...values], [[hyderabad.id, 5]], spelling);
  }
  const both = joinData([hyderabad], fromRows([['name', 'value'], ['Hyderabad', 1], ['Hydrabad', 2]]), 0, 1, 'name');
  assert.deepEqual([...both.values], []);
  assert.deepEqual(both.diagnostics.duplicate, ['Hyderabad', 'Hydrabad']);
});

test('palette handles negative ranges and clamps values outside them', () => {
  assert.equal(linearColor(-100, -100, -50, '#000000', '#ffffff'), '#000000');
  assert.equal(linearColor(-75, -100, -50, '#000000', '#ffffff'), '#808080');
  assert.equal(linearColor(10, -100, -50, '#000000', '#ffffff'), '#ffffff');
});

test('custom imports reject non-polygon, empty, oversized, projected and malformed layers', () => {
  const square = [[[77, 10], [78, 10], [78, 11], [77, 11], [77, 10]]];
  const polygon = (extra = {}) => ({ type: 'Feature', geometry: { type: 'Polygon', coordinates: square }, ...extra });
  const wrap = (...features) => ({ type: 'FeatureCollection', features });
  for (const input of [null, [], { type: 'Feature' }, wrap(), { type: 'FeatureCollection', features: {} }]) {
    assert.throws(() => customFeatures(input), /non-empty GeoJSON FeatureCollection/);
  }
  assert.throws(() => customFeatures(wrap(...Array(10001).fill(polygon()))), /10,000 features/);
  for (const geometry of [
    { type: 'Point', coordinates: [77, 10] }, null, { type: 'Polygon', coordinates: [] },
    { type: 'Polygon', coordinates: [[[500000, 1100000], [510000, 1100000], [510000, 1110000], [500000, 1100000]]] },
    { type: 'Polygon', coordinates: [[[77, 10], [78, 10], [77, 10]]] }, { type: 'MultiPolygon', coordinates: square },
  ]) assert.throws(() => customFeatures(wrap(polygon({ geometry }))), /valid WGS84 Polygon/);
  assert.throws(() => customFeatures(wrap(polygon({ id: { a: 1 } }))), /invalid ID/);
  assert.throws(() => customFeatures(wrap(polygon({ properties: [1] }))), /invalid properties/);
  const [first, second] = customFeatures(wrap(polygon(), polygon({
    id: 0, properties: null, geometry: { type: 'MultiPolygon', coordinates: [square, square] },
  })));
  assert.deepEqual([first.id, first.properties, second.id, second.properties], ['feature-1', {}, '0', {}]);
});