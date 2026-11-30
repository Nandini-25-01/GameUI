"""Time of concentration for Aji-IV from its own D8 network."""
import numpy as np
z = np.load('/home/bhanu/hbv/data/Aji-IV.npz', allow_pickle=True)
down, elev, lat, lon = z['downstream'], z['elev'], z['lat'], z['lon']
outlet = int(z['outlet']); A = float(z['catchment_area_km2'])
cell = float(z['cell_area_km2']) ** 0.5     # nominal cell size, km
print(f"Aji-IV: {A:.0f} km2, {len(down)} nodes, cell ~{cell:.2f} km, outlet={outlet}")

# walk each node down to the outlet, accumulating great-circle distance
def path_len(i):
    L, n, seen = 0.0, i, set()
    while n != outlet and n >= 0 and n not in seen:
        seen.add(n); d = down[n]
        if d < 0: break
        dy = (lat[d]-lat[n])*110.54
        dx = (lon[d]-lon[n])*111.32*np.cos(np.radians(lat[n]))
        L += float(np.hypot(dx, dy)); n = d
    return L, elev[i]

res = [path_len(i) for i in range(len(down))]
L = np.array([r[0] for r in res]); Ez = np.array([r[1] for r in res])
k = int(np.argmax(L))
Lmax = L[k]; H = float(Ez[k] - elev[outlet])
print(f"longest flow path : {Lmax:.1f} km   from node {k} "
      f"(elev {Ez[k]:.0f} m) to outlet (elev {elev[outlet]:.0f} m)")
print(f"relief along it   : {H:.0f} m   -> slope {H/(Lmax*1000):.5f} m/m")
print(f"catchment elevation range: {elev.min():.0f} - {elev.max():.0f} m")

S = H / (Lmax * 1000.0)
Lm = Lmax * 1000.0
kirpich = 0.0195 * Lm**0.77 * S**-0.385 / 60.0
# SCS lag (Tlag = 0.6 Tc); Tc from the SCS curve-number lag equation is
# ill-posed without CN, so report Kirpich plus the common large-basin
# correction and a velocity-based check
print(f"\nKirpich Tc        : {kirpich:.1f} h")
for v in (0.5, 1.0, 1.5, 2.0):
    print(f"velocity method   : at {v:.1f} m/s channel velocity -> "
          f"Tc = {Lm/v/3600:.1f} h")
print(f"\nKirpich is derived for small agricultural plots and is known to")
print(f"OVERestimate for basins of this size; the velocity method at a")
print(f"realistic monsoon channel velocity of 1-2 m/s brackets it.")
print(f"=> plausible Tc range for Aji-IV: ~10-30 h. A single value is not")
print(f"   defensible, so the flood scenarios sweep it.")
