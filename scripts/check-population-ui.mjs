import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

// Render the real settlement markup and ui.js without starting the terrain and
// weather systems; this check exercises data display independently of Cesium Ion.
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
});
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1000, height: 850, deviceScaleFactor: 1 });
  await page.setRequestInterception(true);
  page.on('request', request => {
    if (request.isNavigationRequest() && request.url() === 'http://127.0.0.1:5173/') {
      const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
      request.respond({ status: 200, contentType: 'text/html', body: html });
    } else if (request.url().startsWith('http://127.0.0.1:5173/')) request.continue();
    else request.abort();
  });
  await page.goto('http://127.0.0.1:5173/', { waitUntil: 'domcontentloaded' });
  const result = await page.evaluate(async () => {
    const { DamSimulation } = await import('/src/simulation.js');
    const { DAMS_DATA } = await import('/src/dam.js');
    const { initUI, updateGameHUD } = await import('/src/ui.js');
    window.selectedVillages = [];
    initUI({ onVillageSelect: id => window.selectedVillages.push(id) });
    const simulation = new DamSimulation();
    simulation.reset(DAMS_DATA.find(d => d.id === 'aji4'));
    updateGameHUD(simulation.getMetrics());
    const names = [...document.querySelectorAll('.v-name')].map(e => e.innerText.trim());
    const rows = document.getElementById('villageStatusList').innerText;
    const sourceVisible = !document.getElementById('populationSourceNote').hidden;
    simulation.reset(DAMS_DATA.find(d => d.id === 'jayakwadi'));
    updateGameHUD(simulation.getMetrics());
    const sourceHiddenForOtherDam = document.getElementById('populationSourceNote').hidden;
    simulation.reset(DAMS_DATA.find(d => d.id === 'aji4'));
    updateGameHUD(simulation.getMetrics());
    const panel = document.getElementById('settlementsCard');
    document.body.append(panel);
    panel.classList.remove('collapsed');
    panel.style.cssText = 'position:fixed;left:24px;top:24px;width:390px;z-index:10000;background:#0f172a;';
    document.getElementById('populationSourceNote').open = true;
    window.refreshVillageHUD = () => {
      simulation.villages[0].floodDepth = 1;
      simulation.villages[0].status = 'FLOODED';
      updateGameHUD(simulation.getMetrics());
    };
    return { names, rows, sourceVisible, sourceHiddenForOtherDam };
  });
  for (const name of ['Morana', 'Tarana', 'Madhapar', 'Balambha']) assert.ok(result.names.some(n => n.includes(name)));
  for (const pop of ['1,285', '3,375', '1,415', '3,781']) assert.ok(result.rows.includes(pop));
  assert.equal(result.sourceVisible, true);
  assert.equal(result.sourceHiddenForOtherDam, true);
  for (const id of ['alpha', 'beta', 'gamma', 'delta']) {
    await page.click(`button[data-village-id="${id}"]`);
  }
  await page.focus('button[data-village-id="alpha"]');
  const focusPreserved = await page.evaluate(() => {
    const button = document.activeElement;
    window.refreshVillageHUD();
    return button === document.activeElement;
  });
  assert.equal(focusPreserved, true);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  assert.deepEqual(await page.evaluate(() => window.selectedVillages), ['alpha', 'beta', 'gamma', 'delta', 'alpha', 'alpha']);
  const panel = await page.$('#settlementsCard');
  await panel.screenshot({ path: 'artifacts/aji4-settlements.png' });
  console.log('Browser verification passed: village data, source attribution, pointer/keyboard selection, focus during updates, and switching dams.');
} finally {
  await browser.close();
}
