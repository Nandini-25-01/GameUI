#!/bin/bash
# One at a time: four jobs sharing the GPU cost ~10s/iteration against ~3s
# alone, so contention was losing more than the parallelism gained.
cd /home/bhanu/hbv
for t in aji2 aji3; do
  for m in hbv gr4j; do
    echo ""
    echo "################ $m on $t ################"
    if [ "$m" = hbv ]; then
      ./venv/bin/python src/calibrate_hbv.py --data data/${t}_lumped_era5.npz \
        --starts 1024 --iters 2000 2>&1 | tee outputs/hbv_${t}.log
    else
      ./venv/bin/python src/gr4j.py --data data/${t}_lumped_era5.npz \
        --starts 1024 --iters 2000 2>&1 | tee outputs/gr4j_${t}.log
    fi
  done
done
echo ""
echo 'ALL FOUR COMPLETE'
