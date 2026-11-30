"""A 324 mm design storm: where does the water actually go?"""
import numpy as np
z=np.load('/home/bhanu/hbv/outputs/aji4_bootstrap_76yr.npz',allow_pickle=True)
FC=np.median(z['param_FC']); BETA=np.median(z['param_BETA'])
print(f"median FC={FC:.1f} mm  BETA={BETA:.2f}")
for SM0 in (20.,40.,80.):
    for P in (196.,324.):
        frac=min(SM0/FC,1.0); R=P*frac**BETA; SM1=SM0+P-R
        # with the standard HBV cap: excess above FC becomes recharge
        R_cap=R+max(SM1-FC,0.0); SM1c=min(SM1,FC)
        print(f"  SM0={SM0:5.1f}  P={P:5.0f} -> uncapped: recharge {R:6.1f} mm "
              f"({100*R/P:4.1f}% of storm), SM ends {SM1:6.1f} mm "
              f"(= {SM1/FC:4.2f} x FC)")
        print(f"  {'':21s}    capped: recharge {R_cap:6.1f} mm "
              f"({100*R_cap/P:4.1f}%), SM ends {SM1c:6.1f} mm  "
              f"-> {R_cap/max(R,1e-9):4.1f}x more runoff")
