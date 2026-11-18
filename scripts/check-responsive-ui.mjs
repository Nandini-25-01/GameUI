import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import puppeteer from 'puppeteer-core';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
});

const viewports = [
  [1920, 1080], [1440, 900], [1100, 700], [1024, 768], [768, 1024],
  [390, 844], [375, 667], [360, 640], [320, 568], [844, 390],
];

try {
  const page = await browser.newPage();
  await page.setContent(html, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => {
    document.getElementById('damList').innerHTML = Array.from({ length: 5 }, (_, i) => `
      <div class="dam-card"><div class="dam-card-header"><div class="dam-title-group">
        <div class="dam-icon">🏔️</div><div><div class="dam-name">Dam option ${i + 1}</div>
        <span class="dam-subtitle">River basin and location</span></div></div>
        <span class="dam-badge badge-active">Available</span></div>
        <p class="dam-desc">Manage rainfall and downstream flood risk.</p>
        <button class="select-btn btn-primary">Select dam</button></div>`).join('');
  });

  for (const [width, height] of viewports) {
    await page.setViewport({ width, height, deviceScaleFactor: 1 });
    for (const mode of ['selection', 'preview', 'game', 'game-date']) {
      await page.evaluate(mode => {
        document.getElementById('damSelectionModal').classList.toggle('hidden', mode !== 'selection');
        document.getElementById('landscapePreview').classList.toggle('hidden', mode !== 'preview');
        document.getElementById('previewSideMap').classList.toggle('hidden', mode !== 'preview');
        document.getElementById('gameControlDeck').classList.toggle('hidden', !mode.startsWith('game'));
        document.getElementById('dateControlDeck').classList.toggle('hidden', mode !== 'game-date');
      }, mode);
      await new Promise(resolve => setTimeout(resolve, 350));
      const result = await page.evaluate(mode => {
        const preview = document.getElementById('landscapePreview');
        const sideMap = document.getElementById('previewSideMap');
        const game = document.getElementById('gameControlDeck');
        game.scrollTop = 0;

        const boxes = Object.fromEntries(
          ['damSelectionModal', 'landscapePreview', 'previewSideMap', 'gameControlDeck', 'dateControlDeck']
            .map(id => [id, document.getElementById(id).getBoundingClientRect().toJSON()]),
        );
        boxes['.modal-card'] = document.querySelector('.modal-card').getBoundingClientRect().toJSON();
        if (mode !== 'preview') {
          for (const selector of ['.deck-top-bar', '.deck-left-panel', '.deck-right-column']) {
            boxes[selector] = document.querySelector(selector).getBoundingClientRect().toJSON();
          }
        }
        const overflow = [...document.querySelectorAll('body *')]
          .filter(el => getComputedStyle(el).visibility !== 'hidden')
          .filter(el => el.scrollWidth > el.clientWidth + 2 && !['auto', 'hidden', 'scroll'].includes(getComputedStyle(el).overflowX))
          .filter(el => el.id !== 'cesiumContainer')
          .map(el => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${el.className && typeof el.className === 'string' ? `.${el.className.split(' ')[0]}` : ''}`)
          .slice(0, 10);
        game.scrollTop = game.scrollHeight;
        return {
          boxes,
          bodyWidth: document.documentElement.scrollWidth,
          gameScrollHeight: game.scrollHeight,
          gameClientHeight: game.clientHeight,
          gameOverflow: getComputedStyle(game).overflowY,
          gameScrolledToEnd: game.scrollHeight <= game.clientHeight + 1
            || game.scrollTop >= game.scrollHeight - game.clientHeight - 2,
          damListScrollable: (() => {
            const list = document.getElementById('damList');
            list.scrollTop = list.scrollHeight;
            return list.scrollHeight <= list.clientHeight + 1
              || list.scrollTop >= list.scrollHeight - list.clientHeight - 2;
          })(),
          overflow,
        };
      }, mode);
      const active = mode === 'selection'
        ? ['.modal-card']
        : mode === 'preview'
          ? ['landscapePreview', 'previewSideMap']
          : ['.deck-top-bar', '.deck-left-panel', '.deck-right-column', ...(mode === 'game-date' ? ['dateControlDeck'] : [])];
      const overlaps = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1
        && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
      assert.ok(result.bodyWidth <= width + 1, `${width}x${height} ${mode}: horizontal page overflow`);
      assert.deepEqual(result.overflow, [], `${width}x${height} ${mode}: content overflow`);
      for (const id of active) {
        const box = result.boxes[id];
        assert.ok(box.left >= -1 && box.right <= width + 1, `${width}x${height} ${mode}: ${id} outside viewport`);
      }
      for (let i = 0; i < active.length; i++) {
        for (let j = i + 1; j < active.length; j++) {
          assert.ok(!overlaps(result.boxes[active[i]], result.boxes[active[j]]),
            `${width}x${height} ${mode}: ${active[i]} overlaps ${active[j]}`);
        }
      }
      assert.ok(result.gameScrolledToEnd, `${width}x${height} ${mode}: game controls cannot scroll to the end`);
      assert.ok(result.damListScrollable, `${width}x${height} ${mode}: dam list cannot scroll to the end`);
      if (process.env.RESPONSIVE_SCREENSHOTS && ['preview', 'game'].includes(mode)
        && [390, 1024].includes(width)) {
        await page.evaluate(() => { document.getElementById('gameControlDeck').scrollTop = 0; });
        await page.screenshot({ path: `${process.env.RESPONSIVE_SCREENSHOTS}/${width}x${height}-${mode}.png` });
      }
      console.log(`PASS ${width}x${height} ${mode}`);
    }
  }
} finally {
  await browser.close();
}
