#!/bin/bash
# Team-design benchmark: random opening placement for everyone, seeds 2000+.
cd "$(dirname "$0")"
run() { # name agent opp seeds extra...
  local out=results_team/$1.txt
  local name=$1 agent=$2 opp=$3 seeds=$4; shift 4
  if [ -f $out ]; then return; fi
  local t0=$(date +%s)
  ./catan_sim bench "$agent" "$opp" $seeds 2000 2 rand "$@" > $out.tmp && mv $out.tmp $out
  echo "$name done in $(( $(date +%s) - t0 ))s" >> results_team/progress.log
}
# 4 players, Blue vs 3 scripted
run p4_team_N1 mpc1:team base 150
run p4_team_N2 mpc2:team base 150
run p4_team_N4 mpc4:team:B2 base 150
run p4_team_N8 mpc8:team:B2 base 150
run p4_team_wide_N4 mpc4:team:B2:P8:M16 base 150
run p4_team_abs_N1 mpc1:team:abs base 150
run p4_vpcost_sampled mpc1:K8:vp base 150
run p4_vfcost_expected mpc1:nom:xd base 150
run p4_current mpc1:K8 base 150
run p4_current_abs mpc1:K8:abs base 150
# 2 players, Blue vs 1 scripted
run p2_team_N1 mpc1:team base 300 np=2
run p2_team_N4 mpc4:team:B2 base 300 np=2
run p2_team_abs_N1 mpc1:team:abs base 300 np=2
run p2_vpcost_sampled mpc1:K8:vp base 300 np=2
run p2_vfcost_expected mpc1:nom:xd base 300 np=2
run p2_current mpc1:K8 base 300 np=2
run p2_current_abs mpc1:K8:abs base 300 np=2
# 2 players head to head: current controller vs team design
run p2_current_vs_team mpc1:K8 mpc1:team 300 np=2
# one-change-at-a-time ladder: team cost swapped for the value function, keeping the team's robber and discard rules
run p4_vfcost_expected_teamrobber mpc1:nom:xd:tr base 150
run p2_vfcost_expected_teamrobber mpc1:nom:xd:tr base 300 np=2
echo ALLDONE >> results_team/progress.log
