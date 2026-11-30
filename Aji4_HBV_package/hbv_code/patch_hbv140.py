import ast
p = 'src/train_hbv140.py'
s = open(p).read()

# Select on held-out validation basins rather than taking whatever state the
# last epoch happens to leave. The first run drifted -- train median NSE went
# 0.281 -> 0.246 -> 0.259 -> 0.234 over its final checks -- so the final
# parameters were not the best ones found.
old = """        if ep % 20 == 0 or ep == 1:
            with torch.no_grad():
                s = run(tr).cpu().numpy()
            med = np.nanmedian([nse_np(s[:, k], y[b, a.warmup:])
                                for k, b in enumerate(tr)])
            print(f"  epoch {ep:4d}  loss {float(loss):.4f}  "
                  f"train median NSE {med:.4f}  ({time.time()-t0:.0f}s)", flush=True)"""
new = """        if ep % 10 == 0 or ep == 1:
            with torch.no_grad():
                s_tr = run(tr).cpu().numpy()
                s_va = run(idx['val']).cpu().numpy()
            med = np.nanmedian([nse_np(s_tr[:, k], y[b, a.warmup:])
                                for k, b in enumerate(tr)])
            vmed = np.nanmedian([nse_np(s_va[:, k], y[b, a.warmup:])
                                 for k, b in enumerate(idx['val'])])
            star = ''
            if np.isfinite(vmed) and vmed > best['val']:
                best.update(val=float(vmed), epoch=ep,
                            state={k: v.detach().clone()
                                   for k, v in net.state_dict().items()})
                star = '  <- best'
            print(f"  epoch {ep:4d}  loss {float(loss):.4f}  "
                  f"train {med:.4f}  val {vmed:.4f}  "
                  f"({time.time()-t0:.0f}s){star}", flush=True)"""
assert old in s
s = s.replace(old, new)

s = s.replace("    t0 = time.time()\n    for ep in range(1, a.epochs + 1):",
              "    best = dict(val=-np.inf, epoch=-1, state=None)\n"
              "    t0 = time.time()\n    for ep in range(1, a.epochs + 1):")

# restore the best-validation weights before the final scoring
s = s.replace("    res = {}\n    with torch.no_grad():",
              "    if best['state'] is not None:\n"
              "        net.load_state_dict(best['state'])\n"
              "        print(f\"\\nrestored epoch {best['epoch']} \"\n"
              "              f\"(val median NSE {best['val']:.4f})\", flush=True)\n"
              "\n    res = {}\n    with torch.no_grad():")

s = s.replace('    tag = "dyn" if model.dynamic_params else "static"',
              '    res["best_epoch"] = best["epoch"]\n'
              '    tag = ("dyn" if model.dynamic_params else "static") + "_best"')
open(p, 'w').write(s)
ast.parse(s)
print('patched: best-epoch selection on validation basins')
