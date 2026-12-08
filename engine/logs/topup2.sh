cd /home/claude/catan
node run_experiments.js --skipDone=1 --only=E2b --redo=E2b/N0,E2b/N1,E2b/N2 --games=96
node run_experiments.js --skipDone=1 --only=E7 --redo=E7/mirror --games=160
node run_experiments.js --skipDone=1 --only=E5 --redo=E5/maxnVsPara,E5/paraVsMaxn --games=96
node run_experiments.js --skipDone=1 --only=E6 --redo=E6/off,E6/on,E6/bestTrader --games=32
echo ALLDONE
