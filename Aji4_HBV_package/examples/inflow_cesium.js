// Minimal example: drive a Cesium clock / game loop from the HBV hourly inflow.
// Assumes the CSV is served by your API (or copied next to the page).
// Columns: datetime, median_m3s, p10_m3s, p90_m3s (mm/h columns also present).
async function loadInflow(url) {
  const text = await (await fetch(url)).text();
  const [head, ...rows] = text.trim().split("\n");
  const cols = head.split(",");
  const iT = cols.indexOf("datetime"), iQ = cols.indexOf("median_m3s");
  return rows.map(r => { const c = r.split(",");
    return { t: Cesium.JulianDate.fromIso8601(c[iT].replace(" ", "T") + "Z"), q: +c[iQ] }; });
}
// Linear lookup of inflow (m3/s) at a Cesium JulianDate.
function inflowAt(series, jd) {
  let lo = 0, hi = series.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1;
    Cesium.JulianDate.lessThan(jd, series[m].t) ? hi = m : lo = m; }
  return series[lo].q;
}
