cd /home/claude/catan
node run_experiments.js --skipDone=1 --only=E7 --redo=E7/mirror --games=160
node run_experiments.js --skipDone=1 --only=E5 --redo=E5/maxnVsPara,E5/paraVsMaxn --games=96
node run_experiments.js --skipDone=1 --only=E6 --redo=E6/off,E6/on,E6/bestTrader --games=40
node run_experiments.js --skipDone=1 --only=E3 --redo=E3/vp1,E3/spec1,E3/full1 --games=200
echo ALLDONE
