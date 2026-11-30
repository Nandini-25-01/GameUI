import numpy as np
z = np.load('/home/bhanu/hbv/outputs/aji4_scen76_hourly.npz', allow_pickle=True)
print("zoom keys:", [k for k in z.files if k.startswith('zoom')])
A = float(z['area_km2']); cms = A*1e6/1000/3600
for k in [k for k in z.files if k.startswith('zoom')]:
    v = z[k]; m = np.median(v, 0)*cms
    print(f"  {k:28s} {v.shape}  peak(median member) {m.max():8.0f} m3/s  "
          f"volume {np.median(v.sum(1))/1000*A:7.1f} MCM")
