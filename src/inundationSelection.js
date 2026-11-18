// Bilinear interpolation of the supplied cell-depth runs. The inflow axis uses
// each run's peak flow; the gate axis maps 33–100% opening to 1–3 open groups.
// Values outside the modeled axes are clamped, never extrapolated.
export function planInundationEstimate(manifest, metrics) {
  const scenarios = manifest?.scenarios;
  if (!scenarios?.length || !Number.isFinite(metrics?.inflow) || !Number.isFinite(metrics?.gatePercent)) return null;
  const floods = [...new Map(scenarios.map(s => [s.flood, s])).values()]
    .sort((a, b) => a.inflow_peak_m3s - b.inflow_peak_m3s);
  if (metrics.gatePercent <= 0 || metrics.inflow < floods[0].inflow_peak_m3s * 0.75) return null;

  const flow = Math.max(floods[0].inflow_peak_m3s,
    Math.min(floods.at(-1).inflow_peak_m3s, metrics.inflow));
  const highIndex = floods.findIndex(item => item.inflow_peak_m3s >= flow);
  const low = floods[Math.max(0, highIndex - 1)];
  const high = floods[highIndex];
  const flowWeight = high.inflow_peak_m3s === low.inflow_peak_m3s ? 0
    : (flow - low.inflow_peak_m3s) / (high.inflow_peak_m3s - low.inflow_peak_m3s);
  const gateGroups = Math.max(1, Math.min(3, metrics.gatePercent * 3 / 100));
  const lowerGate = Math.floor(gateGroups);
  const upperGate = Math.ceil(gateGroups);
  const gateWeight = gateGroups - lowerGate;
  const weighted = new Map();
  for (const [flood, fw] of [[low, 1 - flowWeight], [high, flowWeight]]) {
    for (const [gate, gw] of [[lowerGate, 1 - gateWeight], [upperGate, gateWeight]]) {
      const scenario = scenarios.find(item => item.flood === flood.flood && item.gates_open === gate);
      if (!scenario) return null;
      weighted.set(scenario.id, { scenario, weight: (weighted.get(scenario.id)?.weight || 0) + fw * gw });
    }
  }
  const cases = [...weighted.values()].filter(item => item.weight > 1e-10);
  return {
    cases,
    key: cases.map(item => `${item.scenario.id}:${item.weight.toFixed(5)}`).join('|'),
    flowClamped: flow !== metrics.inflow,
    gateGroups
  };
}

export function interpolatedDepthCm(cases, cell, frame, nCells) {
  const index = frame * nCells + cell;
  return cases.reduce((sum, item) => sum + item.weight * item.depth[index], 0);
}
