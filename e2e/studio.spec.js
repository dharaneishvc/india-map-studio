import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { utils, write } from 'xlsx';

test('drills down from a clickable state and switches fine boundary layers', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.region')).toHaveCount(36);
  await page.locator('path[aria-label="Tamil Nadu"]').click();
  await expect(page.getByLabel('Show on map')).toHaveValue('ADM2');
  await expect(page.getByLabel('State / UT')).toHaveValue(/./);
  await page.getByLabel('District', { exact: true }).selectOption({ label: 'Coimbatore' });
  await expect(page.getByLabel('Show on map')).toHaveValue('ADM3');
  await expect(page.getByRole('navigation')).toContainText('Coimbatore');
  await page.getByLabel('Show on map').selectOption('ADM4');
  await expect(page.locator('.region')).toHaveCount(14);
  await expect(page.getByLabel('Show on map')).toHaveValue('ADM4');
  await expect(page.getByLabel('Show on map').locator('option[value="ADM5"]')).toHaveCount(0);
  await page.getByRole('button', { name: 'India', exact: true }).click();
  await expect(page.locator('.region')).toHaveCount(36);
});

test('loads nationwide district view and resolves the district parent', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.region')).toHaveCount(36);
  await page.getByLabel('Show on map').selectOption('ADM2');
  await expect(page.locator('.region')).toHaveCount(735);
  await expect(page.getByLabel('District', { exact: true })).toBeDisabled();
  await page.locator('path[aria-label="Coimbatore"]').click();
  await expect(page.getByLabel('Show on map')).toHaveValue('ADM3');
  await expect(page.getByRole('navigation')).toContainText('Tamil Nadu');
});

test('joins CSV and Excel, styles values, and saves SVG and PNG', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.region')).toHaveCount(36);
  await page.getByLabel('Upload a table').setInputFiles({
    name: 'sample.csv', mimeType: 'text/csv', buffer: Buffer.from('name,value\nTamil Nadu,5\nKerala,10\nOther,99'),
  });
  await expect(page.getByRole('status')).toContainText('Loaded sample.csv');
  await page.getByRole('button', { name: 'Apply data' }).click();
  await expect(page.getByRole('status')).toContainText('2 of 36');
  await expect(page.locator('#issues')).toContainText('Other');
  await page.getByLabel('Linear gradient').selectOption('#fffdf5,#3c132a');
  await expect(page.locator('path[aria-label="Tamil Nadu: 5"]')).toHaveAttribute('fill', '#fffdf5');
  const workbook = utils.book_new();
  utils.book_append_sheet(workbook, utils.aoa_to_sheet([['name', 'value'], ['Goa', 3]]), 'First');
  utils.book_append_sheet(workbook, utils.aoa_to_sheet([['name', 'value'], ['Tamil Nadu', 42]]), 'Second');
  await page.getByLabel('Upload a table').setInputFiles({
    name: 'sample.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: write(workbook, { bookType: 'xlsx', type: 'buffer' }),
  });
  await page.getByLabel('Sheet', { exact: true }).selectOption('Second');
  await page.getByRole('button', { name: 'Apply data' }).click();
  await expect(page.locator('path[aria-label="Tamil Nadu: 42"]')).toBeVisible();
  for (const format of ['SVG', 'PNG']) {
    const ready = page.waitForEvent('download');
    await page.getByRole('button', { name: `Download ${format}` }).click();
    const output = await ready;
    const bytes = await readFile(await output.path());
    if (format === 'SVG') {
      expect(bytes.toString()).toContain('Tamil Nadu: 42');
      expect(bytes.toString()).toContain('geoBoundaries');
    } else {
      expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
      expect(bytes.readUInt32BE(16)).toBe(1800);
      expect(bytes.readUInt32BE(20)).toBe(1480);
    }
  }
});

test('custom GeoJSON accepts pasted rows while reporting ambiguous values', async ({ page }) => {
  await page.route('**/boundaries/catalog.json', route => route.fulfill({ status: 503 }));
  await page.goto('/');
  await expect(page.getByRole('status')).toContainText('You can still import GeoJSON');
  const shape = {
    type: 'Feature', id: '001', properties: { name: 'Local forest' },
    geometry: { type: 'Polygon', coordinates: [[[77, 10], [78, 10], [78, 11], [77, 11], [77, 10]]] },
  };
  await page.getByText('Use your own boundaries').click();
  await page.getByLabel('GeoJSON polygons').setInputFiles({
    name: 'forest.geojson', mimeType: 'application/geo+json',
    buffer: Buffer.from(JSON.stringify({ type: 'FeatureCollection', features: [shape] })),
  });
  await expect(page.getByLabel('Show on map')).toHaveValue('custom');
  await page.getByText('Paste a table').click();
  await page.getByLabel('CSV or tab-separated cells').fill('id\tvalue\n001\t1\n001\t2');
  await page.getByRole('button', { name: 'Use pasted data' }).click();
  await page.getByLabel('Boundary join field').selectOption('@id');
  await page.getByRole('button', { name: 'Apply data' }).click();
  await expect(page.getByRole('status')).toContainText('0 of 1');
  await expect(page.locator('#issues')).toContainText('Duplicate table keys (2): 001, 001');
  await page.getByLabel('CSV or tab-separated cells').fill('id\tvalue\n001\t12');
  await page.getByRole('button', { name: 'Use pasted data' }).click();
  await expect(page.getByRole('status')).toContainText('Pasted table loaded');
  await page.getByRole('button', { name: 'Apply data' }).click();
  await expect(page.getByRole('status')).toContainText('1 of 1');
  await page.locator('path[aria-label="Local forest: 12"]').click();
  await expect(page.locator('#feature')).toContainText('Local forest · value: 12');
});

test('value table is prefilled with area names and colours the map as you type', async ({ page, browserName }) => {
  await page.goto('/');
  await expect(page.locator('.region')).toHaveCount(36);
  await page.getByLabel('State / UT').selectOption({ label: 'Tamil Nadu' });
  await expect(page.locator('#entry-rows tr')).toHaveCount(38);
  await expect(page.locator('#entry-rows th').first()).toHaveText('Ariyalur');
  await page.getByLabel('Value for Coimbatore', { exact: true }).fill('12.5');
  await expect(page.locator('path[aria-label="Coimbatore: 12.5"]')).toBeVisible();
  await page.getByLabel('Value for Erode', { exact: true }).fill('abc');
  await expect(page.getByLabel('Value for Erode', { exact: true })).toHaveAttribute('aria-invalid', 'true');
  const firstCell = page.getByLabel('Value for Chengalpattu', { exact: true });
  await firstCell.click();
  await expect(firstCell).toBeFocused();
  if (browserName === 'firefox') {
    // Firefox hides data on synthetic paste events, so use the real clipboard there.
    await page.evaluate(() => navigator.clipboard.writeText('7\n8\n9'));
    await page.keyboard.press('Control+V');
  } else {
    await firstCell.evaluate((input) => {
      const data = new DataTransfer();
      data.setData('text/plain', '7\n8\n9');
      input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
  }
  await expect(page.getByLabel('Value for Chennai', { exact: true })).toHaveValue('8');
  await expect(page.getByLabel('Value for Coimbatore', { exact: true })).toHaveValue('9');
  await expect(page.getByRole('status')).toContainText('3 of 38');
  await page.getByLabel('District', { exact: true }).selectOption({ label: 'Coimbatore' });
  await page.getByLabel('District', { exact: true }).selectOption('');
  await expect(page.getByRole('navigation')).toContainText('All sub-districts');
  await page.getByLabel('Show on map').selectOption('ADM2');
  await expect(page.getByLabel('Value for Coimbatore', { exact: true })).toHaveValue('9');
  await page.getByRole('button', { name: 'Try sample values' }).click();
  await expect(page.getByRole('status')).toContainText('38 of 38');
  const ready = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Get CSV template' }).click();
  const template = await readFile(await (await ready).path(), 'utf8');
  expect(template.split(/\r?\n/)[0]).toBe('"name",value');
  expect(template).toContain('"Coimbatore",');
});

test('every area on state, district and block maps gets a visible name', async ({ page }) => {
  await page.goto('/');
  const missing = () => page.evaluate(() => {
    const shown = new Set([...document.querySelectorAll('#map svg g[aria-hidden] text')]
      .map(text => [...text.querySelectorAll('tspan')].map(line => line.textContent).join(' ')));
    return [...document.querySelectorAll('.region')]
      .map(path => path.getAttribute('aria-label').split(':')[0]).filter(name => !shown.has(name));
  });
  await expect(page.locator('.region')).toHaveCount(36);
  expect(await missing()).toEqual([]);
  await page.getByLabel('State / UT').selectOption({ label: 'Uttar Pradesh' });
  await expect(page.locator('.region')).toHaveCount(75);
  expect(await missing()).toEqual([]);
  await page.getByLabel('State / UT').selectOption({ label: 'Tamil Nadu' });
  await expect(page.locator('.region')).toHaveCount(38);
  expect(await missing()).toEqual([]);
  await page.getByLabel('District', { exact: true }).selectOption({ label: 'Coimbatore' });
  await page.getByLabel('Show on map').selectOption('ADM4');
  await expect(page.locator('.region')).toHaveCount(14);
  expect(await missing()).toEqual([]);
});
test('shows a whole state by taluk or block and lets names be hidden', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('State / UT').selectOption({ label: 'Tamil Nadu' });
  await expect(page.locator('.region')).toHaveCount(38);
  await page.getByLabel('Show on map').selectOption('ADM4');
  await expect(page.locator('.region')).toHaveCount(420);
  await expect(page.getByRole('navigation')).toContainText('All CD blocks');
  await expect(page.locator('#entry-rows th small').first()).toHaveText('Ariyalur');
  await page.getByLabel('State / UT').selectOption({ label: 'Kerala' });
  await expect(page.locator('.region')).toHaveCount(161);
  await expect(page.locator('#map svg g[aria-hidden] text').first()).toBeVisible();
  await page.getByLabel('Show names').uncheck();
  await expect(page.locator('#map svg g[aria-hidden] text')).toHaveCount(0);
  await page.getByLabel('Show names').check();
  await expect(page.locator('#map svg g[aria-hidden] text').first()).toBeVisible();
});
test('user text is escaped in the page and in well-formed SVG and PNG exports', async ({ page }) => {
  await page.route('**/boundaries/catalog.json', route => route.fulfill({ status: 503 }));
  await page.goto('/');
  const name = '<img src=x onerror="window.pwned=1">\u0001 & Co';
  await page.getByText('Use your own boundaries').click();
  await page.getByLabel('GeoJSON polygons').setInputFiles({
    name: '<b>layer</b>.geojson', mimeType: 'application/geo+json',
    buffer: Buffer.from(JSON.stringify({ type: 'FeatureCollection', features: [{
      type: 'Feature', properties: { name },
      geometry: { type: 'Polygon', coordinates: [[[77, 10], [78, 10], [78, 11], [77, 11], [77, 10]]] },
    }] })),
  });
  await expect(page.locator('.region')).toHaveCount(1);
  await page.getByLabel('Map title').fill('</text><script>window.pwned=2</script>');
  await page.getByLabel('Map title').blur();
  await page.locator('#entry-rows input').fill('5');
  await expect(page.locator('#map svg > text').first()).toHaveText('</text><script>window.pwned=2</script>');
  await page.locator('.region').click();
  await expect(page.locator('#feature')).toContainText('<img src=x');
  await expect(page.getByRole('navigation')).toContainText('<b>layer</b>.geojson');
  expect(await page.evaluate(() => [window.pwned, document.querySelectorAll('img[src="x"]').length])).toEqual([undefined, 0]);
  for (const format of ['SVG', 'PNG']) {
    const ready = page.waitForEvent('download');
    await page.getByRole('button', { name: `Download ${format}` }).click();
    const bytes = await readFile(await (await ready).path());
    if (format === 'PNG') {
      expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
      continue;
    }
    const svg = bytes.toString();
    expect(svg).toContain('&lt;img src=x onerror="window.pwned=1"&gt; &amp; Co');
    expect(svg).not.toContain('\u0001');
    expect(await page.evaluate(text => {
      const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
      return [doc.querySelector('parsererror'), doc.querySelectorAll('script, img').length];
    }, svg)).toEqual([null, 0]);
  }
});

test('a slow boundary load does not replace a newer selection', async ({ page }) => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  let first = true;
  await page.route('**/boundaries/adm2/*.geojson', async route => {
    if (first) {
      first = false;
      await held;
    }
    await route.continue();
  });
  await page.goto('/');
  await expect(page.locator('.region')).toHaveCount(36);
  await page.getByLabel('State / UT').selectOption({ label: 'Kerala' });
  await expect(page.getByRole('status')).toHaveText('Loading boundaries…');
  await page.locator('path[aria-label="Tamil Nadu"]').click();
  await expect(page.locator('.region')).toHaveCount(38);
  const late = page.waitForResponse(response => response.url().includes('/adm2/'));
  release();
  await late;
  await page.waitForTimeout(300);
  await expect(page.locator('.region')).toHaveCount(38);
  await expect(page.getByRole('navigation')).toContainText('Tamil Nadu');
  await expect(page.getByRole('status')).not.toHaveClass(/error/);
});

test('table uploads report bad files and read Excel Unicode text exports', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.region')).toHaveCount(36);
  const upload = (name, buffer) => page.getByLabel('Upload a table').setInputFiles({ name, mimeType: 'text/plain', buffer });
  for (const [name, text, error] of [
    ['empty.csv', '', 'Include a header row'], ['header.csv', 'name,value\n', 'Include a header row'],
    ['dup.csv', 'name,name\nGoa,1', '"name" appears more than once'], ['bad.json', '{', 'Table import failed'],
    ['notes.txt', 'name,value\nGoa,1', 'Use XLSX, XLS, ODS, CSV, TSV, or JSON'],
  ]) {
    await upload(name, Buffer.from(text));
    await expect(page.getByRole('status')).toContainText(error);
    await expect(page.getByRole('status')).toHaveClass(/error/);
  }
  const tsv = 'name\tvalue\nTamil Nadu\t1,234\nKerala\t-5\nGoa\t\n';
  await upload('unicode.tsv', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(tsv, 'utf16le')]));
  await page.getByRole('button', { name: 'Apply data' }).click();
  await expect(page.getByRole('status')).toHaveText('2 of 36 areas matched.');
  await expect(page.locator('path[aria-label="Kerala: -5"]')).toBeVisible();
  await expect(page.locator('#diagnostics')).toBeHidden();
});