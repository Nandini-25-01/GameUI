p = 'src/hbv.py'
s = open(p).read()
old = """        SUZ = SUZ + recharge
        perc = torch.minimum(SUZ, PERC)
        SUZ = SUZ - perc"""
new = """        SUZ = SUZ + recharge
        # Smooth saturating percolation instead of a hard min(SUZ, PERC).
        # The hard form drains SUZ to exactly zero whenever PERC exceeds
        # recharge, which kills q0 and q1 and leaves PERC, UZL, K0 and K1 with
        # no gradient at all -- the optimiser cannot then escape that regime.
        # This form equals SUZ when SUZ << PERC and saturates at PERC, stays
        # bounded by SUZ so the balance still closes, and is differentiable in
        # both arguments everywhere.
        perc = PERC * (1.0 - torch.exp(-SUZ / (PERC + 1e-6)))
        SUZ = SUZ - perc"""
assert old in s
s = s.replace(old, new)
open(p, 'w').write(s)
import ast; ast.parse(s)
print('smoothed percolation')
