# Village terrain, population markers and impact visualisation

During a run, use **Camera View → 2D map / 3D terrain**. The switch keeps the
viewed region and uses the existing Cesium terrain source in 3D. **Villages**
opens the village overview; clicking a settlement flies to its terrain-clamped
marker.

Dot area is proportional to population. The largest village in the selected
scenario has a 36-pixel diameter; other diameters follow
`sqrt(population / maximumPopulation) * 36`. A matching legend appears in
Settlements. Population numbers remain in the panel and are omitted from map
labels. Values remain the existing Meta/CIESIN population estimates.

The **Impact** tab displays the current simulation's per-village casualty counts,
percentages and cumulative timeline. History uses simulated time and resets on
replay. Click an impact row to focus that village. Red map outlines indicate
villages with simulated fatalities. The existing casualty formula is unchanged.

The opt-in preview and impact API have been removed. This update adds no
hydrographs, inundation maps or storage curves.

Validation:

```sh
node --test tests/*.test.js
python3 -m unittest discover -s tests -p 'test_*.py'
npm run build
```
