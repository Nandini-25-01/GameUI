import { renderExposure } from './trainingStory.js';
import { FatalityHistory, maximumPopulation, populationDotDiameter, villageImpact } from './villageVisuals.js';

let history = new FatalityHistory();
let previousKey = '';
let previousLegendKey = '';
export function resetImpactVisuals() {
  history.reset(); previousKey = ''; previousLegendKey = '';
  const list = document.getElementById('fatalityVillageList');
  list?.replaceChildren();
  if (list) delete list.dataset.exposureKey;
  const total = document.getElementById('fatalityTotal');
  if (total) total.textContent = '0';
  drawHistory(history.samples);
}

export function updatePopulationLegend(villages) {
  const legend = document.getElementById('populationDotLegend');
  if (!legend) return;
  const maximum = maximumPopulation(villages);
  const key = String(maximum);
  if (key === previousLegendKey) return;
  previousLegendKey = key;
  legend.replaceChildren();
  // Exact scenario-relative scale, including scenarios with large populations.
  const amounts = [maximum / 4, maximum / 2, maximum].map(Math.round);
  for (const count of amounts) {
    const item = document.createElement('span'); item.className = 'population-legend-item';
    const dot = document.createElement('i');
    const diameter = populationDotDiameter(count, maximum);
    dot.style.width = `${diameter}px`; dot.style.height = `${diameter}px`;
    dot.setAttribute('aria-hidden', 'true');
    item.append(dot, document.createTextNode(count.toLocaleString('en-IN'))); legend.append(item);
  }
}

export function updateImpactVisuals(metrics) {
  const villages = metrics.villages || [];
  if (renderExposure(metrics)) { updatePopulationLegend(villages); return; }
  const chart = document.getElementById('fatalityChart'); if (chart) chart.hidden = false;
  const values = document.getElementById('impactValues'); if (values) values.style.display = '';
  updatePopulationLegend(villages);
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
  const maximum = Math.max(1, ...samples.map(s => s.fatalities));
  const duration = Math.max(3600, samples.at(-1).seconds);
  ctx.clearRect(0, 0, width, height);
  const x = value => 54 + value / duration * (width - 78);
  const y = value => height - 38 - value / maximum * (height - 64);
  ctx.strokeStyle = '#334155'; ctx.lineWidth = 1;
  ctx.font = '16px sans-serif'; ctx.fillStyle = '#cbd5e1';
  for (const fraction of [0, 0.5, 1]) {
    const top = y(maximum * fraction);
    ctx.beginPath(); ctx.moveTo(54, top); ctx.lineTo(width - 24, top); ctx.stroke();
    ctx.textAlign = 'right'; ctx.fillText(Math.round(maximum * fraction).toLocaleString('en-IN'), 46, top + 5);
  }
  ctx.textAlign = 'left'; ctx.fillText('0 h', 54, height - 10);
  ctx.textAlign = 'right'; ctx.fillText(`${(duration / 3600).toFixed(1)} h`, width - 24, height - 10);
  ctx.beginPath();
  samples.forEach((sample, i) => i ? ctx.lineTo(x(sample.seconds), y(sample.fatalities)) : ctx.moveTo(x(sample.seconds), y(sample.fatalities)));
  ctx.strokeStyle = '#fb7185'; ctx.lineWidth = 3; ctx.stroke();
  const last = samples.at(-1);
  ctx.fillStyle = '#fb7185'; ctx.beginPath(); ctx.arc(x(last.seconds), y(last.fatalities), 4, 0, Math.PI * 2); ctx.fill();
  canvas.setAttribute('aria-label', `Cumulative simulated fatalities: ${last.fatalities}, at ${(last.seconds / 3600).toFixed(2)} simulated hours`);
}
