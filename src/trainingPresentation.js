/** Presentation rules keep the realised future out of the operator's briefing. */
export function visibleHydrographRows(rows, serverState) {
  if (!serverState || serverState.phase === 'DEBRIEF') return rows;
  return rows.filter(row => row.hour <= serverState.modelHour);
}

export function hydraulicReferenceLabel(serverState) {
  const hour = serverState.modelHour.toFixed(1);
  if (serverState.exerciseMode === 'challenge' && serverState.phase !== 'DEBRIEF') {
    return `Model hour ${hour}`;
  }
  return `Supplied HEC-RAS scenario ${serverState.scenarioId} · model hour ${hour}`;
}

/** Whole-person display values which sum to the rounded peak total. */
export function peakExposureSummary(state) {
  const chosen = state.comparison?.find(row => row.gateGroups === state.gateGroups);
  if (!Number.isFinite(chosen?.peakExposedPopulation) || !chosen?.villages?.length ||
      chosen.villages.some(v => !Number.isFinite(v.exposedAtPeakPopulation) || v.exposedAtPeakPopulation < 0)) return null;
  const rawTotal = chosen.villages.reduce((sum, v) => sum + v.exposedAtPeakPopulation, 0);
  if (Math.abs(rawTotal - chosen.peakExposedPopulation) > 1e-5) return null;
  const rows = chosen.villages.map(v => ({id:v.id, name:v.name,
    exposed:Math.floor(v.exposedAtPeakPopulation), raw:v.exposedAtPeakPopulation,
    outsideModel:Number.isFinite(v.unknownPopulation) ? Math.round(v.unknownPopulation) : null}));
  const total = Math.round(chosen.peakExposedPopulation);
  const remainder = total - rows.reduce((sum, row) => sum + row.exposed, 0);
  if (remainder < 0 || remainder > rows.length) return null;
  const order = rows.map((row, index) => ({index, fraction:row.raw-row.exposed}))
    .sort((a,b) => b.fraction-a.fraction || a.index-b.index);
  for (let i=0; i<remainder; i++) rows[order[i].index].exposed++;
  return {total, rows};
}
