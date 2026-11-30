import numpy as np
for f in ('/home/bhanu/hbv/data/aji4_static.npz','/home/bhanu/hbv/data/Aji-IV.npz',
          '/home/bhanu/hbv/data/aji4_lumped_era5.npz'):
    try:
        z=np.load(f,allow_pickle=True)
        print(f"\n{f}")
        for k in z.files:
            v=z[k]
            if v.dtype.kind in 'fiu' and v.size<=6:
                print(f"  {k}: {v.ravel()[:6]}")
            else:
                print(f"  {k}: shape {v.shape} dtype {v.dtype}")
    except Exception as e:
        print(f"\n{f}: {type(e).__name__} {e}")
