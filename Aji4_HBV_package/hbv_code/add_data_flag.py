import ast
for p, anchor in (("src/calibrate_hbv.py", 'ap.add_argument("--starts"'),
                  ("src/train_dhbv.py", 'ap.add_argument("--epochs"')):
    s = open(p).read()
    # Let the forcing product be chosen at run time so the same code can be
    # scored on CHIRPS or ERA5-Land without editing a constant.
    s = s.replace('D = "/home/bhanu/hbv/data/aji4_lumped.npz"',
                  'D = "/home/bhanu/hbv/data/aji4_lumped.npz"   # default; --data overrides')
    s = s.replace(anchor, 'ap.add_argument("--data", default=D)\n    ' + anchor, 1)
    s = s.replace("z = np.load(D, allow_pickle=True)", "z = np.load(a.data, allow_pickle=True)")
    # tag outputs by forcing so the two sets never overwrite each other
    s = s.replace('f"{OUT}/hbv_simple_aji4', 'f"{OUT}/hbv_simple_aji4{TAG}')
    s = s.replace('f"{OUT}/dhbv_aji4', 'f"{OUT}/dhbv_aji4{TAG}')
    s = s.replace("    dev = ", "    TAG = '_era5' if 'era5' in a.data else ''\n    dev = ", 1)
    open(p, "w").write(s)
    ast.parse(s)
    print(f"patched {p}")
