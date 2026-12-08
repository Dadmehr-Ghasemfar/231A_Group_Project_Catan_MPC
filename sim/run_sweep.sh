#!/bin/bash
# Runs every benchmark config; skips configs whose output file is complete.
cd "$(dirname "$0")"
run() { # name agent opp seeds seedBase
  local out=results/$1.txt
  local want=$(( $4 * 4 ))
  if [ -f $out ] && [ $(wc -l < $out) -ge $want ]; then return; fi
  local t0=$(date +%s)
  ./catan_sim bench "$2" "$3" $4 ${5:-1000} 2 > $out.tmp && mv $out.tmp $out
  echo "$1 done in $(( $(date +%s) - t0 ))s" >> results/progress.log
}
OPEN=place:A8:Fm
# tuning of the opening objective (tuning seeds 6000+, N=0 agent vs three N=0 pip-opening players)
run tune_orig_pips greedy greedy 300 6000
run tune_orig_maxn greedy:place greedy 300 6000
run tune_flat_pips greedy:Fm greedy 300 6000
run tune_flat_maxn_a2 greedy:place:Fm greedy 300 6000
run tune_flat_maxn_a4 greedy:place:A4:Fm greedy 300 6000
run tune_flat_maxn_a8 greedy:place:A8:Fm greedy 300 6000
run tune_flat_maxn_a16 greedy:place:A16:Fm greedy 300 6000
# opening study on report seeds: N=1 agent vs three scripted players
run open_orig_maxn mpc1:K8:place base 150
run open_flat_pips mpc1:K8:Fm base 150
run open_flat_maxn_a2 mpc1:K8:place:Fm base 150
run open_flat_maxn_a8 mpc1:K8:$OPEN base 150
# main sweep: lookahead N vs three opponent types
for N in 0 1 2 3 4 5 6 7 8; do
  for opp in base greedy:$OPEN mpc1:K8:$OPEN; do
    oname=${opp%%:*}
    if [ $N -eq 0 ]; then agent=greedy:$OPEN; elif [ $N -le 2 ]; then agent=mpc$N:K8:$OPEN; else agent=mpc$N:K8:B2:$OPEN; fi
    run sweep_${oname}_N$N "$agent" "$opp" 50
  done
done
# full tree vs two-level branching at N=3 (first 25 seeds of the sweep)
run tree_full_N3 mpc3:K8:$OPEN base 25
echo ALLDONE >> results/progress.log
