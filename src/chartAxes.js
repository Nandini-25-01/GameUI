const axisNumber = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 6 });
const tinyAxisNumber = new Intl.NumberFormat('en-IN', { notation: 'scientific', maximumFractionDigits: 2 });
const formatTick = value => (value !== 0 && Math.abs(value) < 0.001 ? tinyAxisNumber : axisNumber).format(value);

function niceStep(interval) {
  const magnitude = 10 ** Math.floor(Math.log10(interval));
  const fraction = interval / magnitude;
  const multiplier = [1, 2, 5, 10].find(step => step >= fraction);
  return multiplier * magnitude;
}

export function zeroBasedTicks(maximum, { minimumStep = 0, intervals = 4 } = {}) {
  const target = maximum || 1;
  const step = Math.max(minimumStep, niceStep(target / intervals));
  const count = Math.ceil(target / step);
  return Array.from({ length: count + 1 }, (_, index) => index * step);
}

export function timeTicks(start, end) {
  const step = niceStep((end - start) / 4);
  const ticks = [start];
  for (let index = Math.ceil((start + step / 2) / step); index * step <= end - step / 2; index++) {
    ticks.push(index * step);
  }
  return [...ticks, end];
}

export function drawChartAxes(ctx, { left, right, top, bottom, xTicks, yTicks, xLabel, yLabel }) {
  const x = value => left + (value - xTicks[0]) / (xTicks.at(-1) - xTicks[0]) * (right - left);
  const y = value => bottom - (value - yTicks[0]) / (yTicks.at(-1) - yTicks[0]) * (bottom - top);

  ctx.save();
  ctx.lineWidth = 1;
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '14px system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (const tick of yTicks) {
    const position = y(tick);
    ctx.strokeStyle = '#294557';
    ctx.beginPath();
    ctx.moveTo(left, position);
    ctx.lineTo(right, position);
    ctx.stroke();
    ctx.fillText(formatTick(tick), left - 7, position);
  }

  ctx.strokeStyle = '#658196';
  ctx.beginPath();
  ctx.moveTo(left, top);
  ctx.lineTo(left, bottom);
  ctx.lineTo(right, bottom);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const tick of xTicks) {
    const position = x(tick);
    ctx.beginPath();
    ctx.moveTo(position, bottom);
    ctx.lineTo(position, bottom + 4);
    ctx.stroke();
    ctx.fillText(formatTick(tick), position, bottom + 7);
  }

  ctx.fillStyle = '#e2e8f0';
  ctx.font = '600 15px system-ui, sans-serif';
  ctx.fillText(xLabel, (left + right) / 2, bottom + 26);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillText(yLabel, left, top - 10);
  ctx.restore();
  return { x, y };
}
