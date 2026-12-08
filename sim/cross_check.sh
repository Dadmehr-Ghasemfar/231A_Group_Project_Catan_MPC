#!/bin/bash
# Plays the same seeds in the JavaScript engine and in catan_sim and compares winner, turns and final VP.
# ENGINE defaults to catan_core.js; set ENGINE=applet_engine.js to check the applet's engine (use :place:A8:Fm specs there).
cd "$(dirname "$0")"
g++ -O3 -std=c++17 -pthread catan_sim.cpp -o catan_sim || exit 1
fail=0
while read -r cfg; do
  for s in 21 22 23; do
    a=$(node js_game.js $s $cfg)
    b=$(./catan_sim game $s $cfg)
    if [ "$a" == "$b" ]; then echo "same  seed $s  [$cfg]  $a"; else echo "DIFF  seed $s  [$cfg]  js=$a  c++=$b"; fail=1; fi
  done
done <<'LIST'
base base base base
greedy base base base
mpc1:K8 base greedy base
base mpc2:K4 base base
mpc1:K8:place base base greedy:place
mpc1:par:K8 base base base
mpc1:nom base base base
LIST
exit $fail
