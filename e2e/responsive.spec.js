import { expect, test } from '@playwright/test';

const controls = 'select, input, textarea, button, summary';

async function overflow(page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

async function openAllDetails(page) {
  await page.evaluate(() => document.querySelectorAll('details').forEach(d => { d.hidden = false; d.open = true; }));
}

test('fits the viewport without sideways scrolling', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.region')).toHaveCount(36);
  await openAllDetails(page);
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  const viewport = page.viewportSize();
  const outside = await page.locator(controls).evaluateAll((nodes, width) => nodes
    .filter(n => n.getClientRects().length)
    .map(n => ({ n: n.id || n.textContent.trim(), r: n.getBoundingClientRect() }))
    .filter(({ r }) => r.left < -1 || r.right > width + 1)
    .map(({ n }) => n), viewport.width);
  expect(outside).toEqual([]);

  const map = await page.locator('#map svg').boundingBox();
  const panel = await page.locator('#map').boundingBox();
  expect(map.width).toBeGreaterThanOrEqual(panel.width - 4);
  expect(map.width).toBeGreaterThanOrEqual(Math.min(280, viewport.width - 48));
  expect(map.height / map.width).toBeCloseTo(740 / 900, 2);

  await expect(page.getByRole('contentinfo')).toContainText('Developed by Dharaneish V C');
  await expect(page.getByRole('link', { name: 'GitHub' })).toHaveAttribute('href', 'https://github.com/dharaneishvc');
  await expect(page.getByRole('link', { name: 'LinkedIn' })).toHaveAttribute('href', 'https://www.linkedin.com/in/dharaneishvc');

  const head = await page.locator('.brand').boundingBox();
  const local = await page.locator('.local').boundingBox();
  if (local) expect(head.x + head.width <= local.x || head.y + head.height <= local.y).toBe(true);
});

test('keeps long names and diagnostics inside the screen', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.region')).toHaveCount(36);
  const long = 'Very long column name for a population indicator that wraps on small screens';
  await page.getByLabel('Upload a table').setInputFiles({
    name: 'a-very-long-file-name-used-to-check-that-status-text-wraps-correctly-on-phones.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(`name,"${long}"\nTamil Nadu,5\nKerala,10\n${'Unmatched-place-name-without-spaces'.repeat(4)},99`),
  });
  await page.getByRole('button', { name: 'Apply data' }).click();
  await expect(page.getByRole('status')).toContainText('2 of 36');
  await page.getByLabel('Map title').fill('Children aged 0 to 6 as a share of population, 2011, all states');
  await openAllDetails(page);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test('drill-down keeps the map in view after a change', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.region')).toHaveCount(36);
  await page.getByLabel('State / UT').selectOption({ label: 'Kerala' });
  await expect(page.getByLabel('Show on map')).toHaveValue('ADM2');
  await expect(page.locator('.region').first()).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test('touch: tapping a state and district drills down', async ({ page, hasTouch }) => {
  test.skip(!hasTouch, 'touch devices only');
  await page.goto('/');
  await expect(page.locator('.region')).toHaveCount(36);
  await page.locator('path[aria-label="Tamil Nadu"]').tap();
  await expect(page.getByLabel('Show on map')).toHaveValue('ADM2');
  await expect(page.getByRole('navigation')).toContainText('Tamil Nadu');
  await page.locator('path[aria-label="Coimbatore"]').tap();
  await expect(page.getByLabel('Show on map')).toHaveValue('ADM3');
  await expect(page.getByRole('navigation')).toContainText('Coimbatore');
  for (const crumb of await page.getByRole('navigation').getByRole('button').all()) {
    expect((await crumb.boundingBox()).height).toBeGreaterThanOrEqual(40);
  }
  await page.getByRole('navigation').getByRole('button', { name: 'India', exact: true }).tap();
  await expect(page.locator('.region')).toHaveCount(36);
});

test('touch: controls are large enough to tap and do not trigger iOS zoom', async ({ page, hasTouch }) => {
  test.skip(!hasTouch, 'touch devices only');
  await page.goto('/');
  await expect(page.locator('.region')).toHaveCount(36);
  await openAllDetails(page);
  const small = await page.locator('select, input:not([type=checkbox]), textarea, button').evaluateAll(nodes => nodes
    .filter(n => n.getClientRects().length)
    .map(n => ({ id: n.id || n.textContent.trim(), h: n.getBoundingClientRect().height, f: parseFloat(getComputedStyle(n).fontSize) }))
    .filter(({ h, f }) => h < 40 || f < 16));
  expect(small).toEqual([]);
  for (const link of await page.getByRole('contentinfo').getByRole('link').all()) {
    expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(40);
  }
});

test('narrow screens show the map before the controls', async ({ page }) => {
  test.skip(page.viewportSize().width > 900, 'single-column layouts only');
  await page.goto('/');
  await expect(page.locator('.region')).toHaveCount(36);
  const map = await page.locator('.canvas-panel').boundingBox();
  const aside = await page.locator('aside').boundingBox();
  expect(map.y).toBeLessThan(aside.y);
});

test('keyboard: area menu and buttons are reachable', async ({ page, isMobile }) => {
  test.skip(isMobile, 'desktop keyboards only');
  await page.goto('/');
  await expect(page.locator('.region')).toHaveCount(36);
  const seen = new Set();
  for (let i = 0; i < 30 && !seen.has('layer'); i++) {
    await page.keyboard.press('Tab');
    seen.add(await page.evaluate(() => document.activeElement?.id));
  }
  expect(seen).toContain('state');
  expect(seen).toContain('layer');
});

test('captures a screenshot for visual review', async ({ page }, info) => {
  await page.goto('/');
  await expect(page.locator('.region')).toHaveCount(36);
  await page.getByRole('button', { name: 'Try sample values' }).click();
  await expect(page.getByRole('status')).toContainText('of 36');
  await info.attach('page', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  if (process.env.SCREENSHOT_DIR) {
    await page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/${info.project.name}.png`, fullPage: true });
  }
});
