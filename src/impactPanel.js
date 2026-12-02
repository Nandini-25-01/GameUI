import { renderExposure } from './trainingStory.js';
import { FatalityHistory, villageImpact } from './villageVisuals.js';
import { drawChartAxes, zeroBasedTicks } from './chartAxes.js';

let history = new FatalityHistory();
let previousKey = '';
export function resetImpactVisuals() {
  history.reset(); previousKey = '';
  const list = document.getElementById('fatalityVillageList');
  list?.replaceChildren();
  if (list) delete list.dataset.exposureKey;
  const total = document.getElementById('fatalityTotal');
  if (total) total.textContent = '0';
  drawHistory(history.samples);
}

export function updateImpactVisuals(metrics) {
  const villages = metrics.villages || [];
  if (renderExposure(metrics)) return;
  const chart = document.getElementById('fatalityChart'); if (chart) chart.hidden = false;
  const values = document.getElementById('impactValues'); if (values) values.style.display = '';
  const impacts = villages.map(villageImpact);
  const total = impacts.reduce((sum, v) => sum + v.fatalities, 0);
  const seconds = Math.max(0, metrics.simulatedSeconds || 0);
  history.record(seconds, total);
  const key = JSON.stringify([metrics.gamePhase, seconds, impacts]);
  if (key === previousKey) return;
  previousKey = key;
  const totalElement = document.getElementById('fatalityTotal');
  if (totalElement) totalElement.textContent = total.toLocaleString('en-IN');
  const time = document.getElementById('fatalityTime');
  if (time) time.textContent = metrics.gamePhase === 'OBSERVATION' ? 'Awaiting the gate decision'
    : `${(seconds / 3600).toFixed(2)} simulated hours${metrics.isGameOver ? ' · result' : ''}`;
  const list = document.getElementById('fatalityVillageList');
  if (list) {
    const existing = new Map([...list.children].map(row => [row.dataset.villageId, row]));
    impacts.forEach((impact, index) => {
      let row = existing.get(impact.id);
      if (!row) {
        row = document.createElement('button'); row.type = 'button';
        row.className = 'fatality-village'; row.dataset.villageId = impact.id;
        row.innerHTML = '<span class="fatality-row-heading"><span class="impact-name"></span><strong class="impact-count"></strong></span><span class="impact-track"><span class="impact-fill"></span></span><span class="impact-detail"></span>';
      }
      row.querySelector('.impact-name').textContent = impact.name;
      row.querySelector('.impact-count').textContent = impact.fatalities.toLocaleString('en-IN');
      row.querySelector('.impact-fill').style.width = `${impact.percent}%`;
      row.querySelector('.impact-detail').textContent = `${impact.percent.toFixed(1)}% of ${impact.population.toLocaleString('en-IN')} population`;
      row.setAttribute('aria-label', `View ${impact.name}: ${impact.fatalities} simulated fatalities, ${impact.percent.toFixed(1)} percent of population`);
      if (list.children[index] !== row) list.insertBefore(row, list.children[index] || null);
      existing.delete(impact.id);
    });
    existing.forEach(row => row.remove());
  }
  drawHistory(history.samples);
}

function drawHistory(samples) {
  const canvas = document.getElementById('fatalityChart');
  const ctx = canvas?.getContext('2d');
  if (!ctx) return;
  const width = canvas.width, height = canvas.height;
  const last = samples.at(-1);
  const maximum = Math.max(...samples.map(s => s.fatalities));
  ctx.clearRect(0, 0, width, height);
  const { x, y } = drawChartAxes(ctx, {
    left: 66, right: width - 32, top: 32, bottom: height - 49,
    xTicks: zeroBasedTicks(Math.max(1, last.seconds / 3600)),
    yTicks: zeroBasedTicks(maximum, { minimumStep: 1 }),
    xLabel: 'Simulation time (h)',
    yLabel: 'Cumulative simulated fatalities (people)'
  });
  ctx.beginPath();
  samples.forEach((sample, i) => {
    const hour = sample.seconds / 3600;
    if (i) ctx.lineTo(x(hour), y(sample.fatalities));
    else ctx.moveTo(x(hour), y(sample.fatalities));
  });
  ctx.strokeStyle = '#fb7185'; ctx.lineWidth = 3; ctx.stroke();
  ctx.fillStyle = '#fb7185'; ctx.beginPath(); ctx.arc(x(last.seconds / 3600), y(last.fatalities), 4, 0, Math.PI * 2); ctx.fill();
  canvas.setAttribute('aria-label', `Cumulative simulated fatalities: ${last.fatalities}, at ${(last.seconds / 3600).toFixed(2)} simulated hours`);
}
