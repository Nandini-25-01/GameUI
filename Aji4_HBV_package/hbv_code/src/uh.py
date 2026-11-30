import numpy as np, torch, sys
sys.path.insert(0,'/home/bhanu/hbv/src')
import hbv as H
z=np.load('/home/bhanu/hbv/outputs/aji4_bootstrap_76yr.npz',allow_pickle=True)
mb=z['param_MAXBAS']
print("MAXBAS ensemble: median %.3f  p10 %.3f  p90 %.3f  min %.3f  max %.3f"
      % (np.median(mb),np.percentile(mb,10),np.percentile(mb,90),mb.min(),mb.max()))
print("\nDaily-step triangular UH actually applied, per member:")
uh=H.triangular_uh(torch.tensor(mb,dtype=torch.float64)).numpy()
for q,lab in [(10,'p10'),(50,'median'),(90,'p90')]:
    v=float(np.percentile(mb,q))
    u=H.triangular_uh(torch.tensor([v],dtype=torch.float64)).numpy()[0]
    print(f"  MAXBAS={v:.3f} ({lab}): UH = {np.round(u[:4],4)}")
frac=(uh[:,0]>0.999).mean()
print(f"\n{100*frac:.0f}% of the 50 members have UH[0] > 0.999 "
      f"-- i.e. the daily routing is a NO-OP for them.")
print(f"mean UH[0] = {uh[:,0].mean():.4f}, mean UH[1] = {uh[:,1].mean():.4f}")
print("\nReason: with bin centres at t=0.5,1.5,... any MAXBAS<=1.5 puts all")
print("weight in bin 0. The daily record cannot constrain sub-daily timing,")
print("so MAXBAS calibrated to the edge of where it stops doing anything.")
