"""Summarize benchmark results into summary.json and SVG figures."""
import json, math, os, glob
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

RES = "./results"
FIG = "./report/fig"
os.makedirs(FIG, exist_ok=True)

INK = "#191919"
INK2 = "#666666"
GRID = "#e6e6e6"
SERIES = {"base": "#257de0", "greedy": "#f47230", "mpc1": "#00b894"}
OPP_LABEL = {"base": "vs 3 scripted", "greedy": "vs 3 greedy (N=0)", "mpc1": "vs 3 MPC (N=1)"}

plt.rcParams.update({
    "font.family": "DejaVu Sans", "font.size": 9, "axes.edgecolor": INK2, "axes.labelcolor": INK2,
    "xtick.color": INK2, "ytick.color": INK2, "axes.spines.top": False, "axes.spines.right": False,
    "axes.linewidth": 0.8, "svg.fonttype": "none",
})


def load(name):
    path = os.path.join(RES, name + ".txt")
    if not os.path.exists(path):
        return None
    rows = []
    for line in open(path):
        f = line.split()
        if len(f) < 8:
            continue
        rows.append(dict(seed=int(f[0]), seat=int(f[1]), winner=int(f[2]), turns=int(f[3]), vp=int(f[4]),
                         moves=int(f[5]), ms=float(f[6]), nodes=int(f[7])))
    return rows


def wilson(w, n, z=1.96):
    if n == 0:
        return (0, 0, 0)
    p = w / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return (p, c - h, c + h)


def summarize(rows):
    n = len(rows)
    w = sum(1 for r in rows if r["winner"] == r["seat"])
    p, lo, hi = wilson(w, n)
    moves = sum(r["moves"] for r in rows)
    wins = [r["turns"] for r in rows if r["winner"] == r["seat"]]
    return dict(games=n, wins=w, win=p, lo=lo, hi=hi, vp=sum(r["vp"] for r in rows) / n,
                ms=(sum(r["ms"] for r in rows) / moves) if moves else 0.0,
                nodes=(sum(r["nodes"] for r in rows) / moves) if moves else 0.0,
                rounds_to_win=(sum(wins) / len(wins) / 4) if wins else None)


summary = {}
for path in sorted(glob.glob(os.path.join(RES, "*.txt"))):
    name = os.path.basename(path)[:-4]
    rows = load(name)
    if rows:
        summary[name] = summarize(rows)

# paired comparison: full tree vs two-level branching at N=3, same seeds
full = load("tree_full_N3")
trunc = load("sweep_base_N3")
if full and trunc:
    seeds = {r["seed"] for r in full}
    t = [r for r in trunc if r["seed"] in seeds]
    summary["tree_compare"] = dict(full=summarize(full), branch2=summarize(t))

json.dump(summary, open("./report/summary.json", "w"), indent=1)


def style(ax):
    ax.grid(axis="y", color=GRID, linewidth=0.6)
    ax.set_axisbelow(True)
    ax.tick_params(length=0)


# Figure 1: win rate vs lookahead
fig, ax = plt.subplots(figsize=(6.8, 2.3))
style(ax)
ax.axhline(25, color=INK2, linewidth=0.8, linestyle=(0, (3, 3)))
ax.text(8.45, 25, "chance", color=INK2, va="center", fontsize=8)
for opp in ["base", "greedy", "mpc1"]:
    xs, ys, los, his = [], [], [], []
    for N in range(9):
        s = summary.get(f"sweep_{opp}_N{N}")
        if s:
            xs.append(N); ys.append(100 * s["win"]); los.append(100 * (s["win"] - s["lo"])); his.append(100 * (s["hi"] - s["win"]))
    if not xs:
        continue
    off = {"base": -0.12, "greedy": 0, "mpc1": 0.12}[opp]
    xo = [x + off for x in xs]
    ax.errorbar(xo, ys, yerr=[los, his], color=SERIES[opp], linewidth=2, marker="o", markersize=5,
                markeredgecolor="white", markeredgewidth=1.2, elinewidth=1, capsize=0, label=OPP_LABEL[opp], alpha=1)
ax.set_xticks(range(9))
ax.set_xlabel("Blue's lookahead N (rounds)")
ax.set_ylabel("Blue win rate (%)")
ax.set_xlim(-0.4, 9.2)
ax.set_ylim(0, 65)
leg = ax.legend(frameon=False, loc="upper left", ncol=3, fontsize=8, handlelength=1.6)
for t in leg.get_texts():
    t.set_color(INK)
fig.tight_layout()
fig.savefig(f"{FIG}/winrate.svg")
plt.close(fig)

# Figure 2: compute per move vs lookahead
fig, ax = plt.subplots(figsize=(6.8, 1.65))
style(ax)
xs, ys = [], []
for N in range(9):
    rows = []
    for opp in ["base", "greedy", "mpc1"]:
        r = load(f"sweep_{opp}_N{N}")
        if r:
            rows += r
    moves = sum(r["moves"] for r in rows)
    if moves:
        xs.append(N); ys.append(sum(r["ms"] for r in rows) / moves)
if xs:
    ax.plot(xs, ys, color=SERIES["base"], linewidth=2, marker="o", markersize=5, markeredgecolor="white", markeredgewidth=1.2)
    for x, y in zip(xs, ys):
        if x in (0, 1, 2, 8):
            lab = f"{y:.2f} ms" if y < 1 else (f"{y:.0f} ms" if y < 1000 else f"{y/1000:.1f} s")
            ax.annotate(lab, (x, y), textcoords="offset points", xytext=(0, 8), ha="center", fontsize=8, color=INK)
tc = summary.get("tree_compare")
if tc:
    yf = tc["full"]["ms"]
    ax.plot([3], [yf], marker="o", markersize=6, markerfacecolor="white", markeredgecolor=SERIES["base"], markeredgewidth=1.5, linestyle="none")
    ax.annotate(f"full tree at N=3: {yf:.0f} ms", (3, yf), textcoords="offset points", xytext=(8, 6), ha="left", fontsize=8, color=INK2)
ax.set_yscale("log")
ax.set_xticks(range(9))
ax.set_xlim(-0.4, 8.6)
ax.set_xlabel("Blue's lookahead N (rounds)")
ax.set_yticks([0.1, 1, 10, 100, 1000])
ax.set_yticklabels(["0.1", "1", "10", "100", "1000"])
ax.set_ylim(0.03, 2000)
ax.set_ylabel("ms per move")
fig.tight_layout()
fig.savefig(f"{FIG}/compute.svg")
plt.close(fig)

# Figure 3: opening study, two panels
fig, (a1, a2) = plt.subplots(1, 2, figsize=(6.8, 1.95), gridspec_kw={"width_ratios": [1.25, 1]})
configs = [("open_orig_maxn", "Search, as specified"), ("open_flat_maxn_a2", "Search, flat values"),
           ("open_flat_pips", "Most pips"), ("open_flat_maxn_a8", "Search, flat values, α=8")]
labels, vals, errs = [], [], [[], []]
for key, lab in configs:
    s = summary.get(key)
    if s:
        labels.append(lab); vals.append(100 * s["win"]); errs[0].append(100 * (s["win"] - s["lo"])); errs[1].append(100 * (s["hi"] - s["win"]))
y = list(range(len(labels)))
colors = [SERIES["base"] if l.endswith("α=8") else "#9fc3ee" for l in labels]
a1.barh(y, vals, xerr=errs, color=colors, height=0.6, error_kw=dict(ecolor=INK2, elinewidth=1, capsize=0))
for yi, v in zip(y, vals):
    a1.text(1.5, yi, f"{v:.0f}%", va="center", color="white", fontsize=8, fontweight="bold")
a1.axvline(25, color=INK2, linewidth=0.8, linestyle=(0, (3, 3)))
a1.set_yticks(y)
a1.set_yticklabels(labels, color=INK)
a1.set_xlim(0, 55)
a1.set_xlabel("win rate vs 3 scripted (%)")
a1.set_title("N=1 agent, four ways to open", fontsize=9, color=INK, loc="left")
a1.tick_params(length=0)
a1.grid(axis="x", color=GRID, linewidth=0.6)
a1.set_axisbelow(True)
tx, ty, te = [], [], [[], []]
for a in [2, 4, 8, 16]:
    s = summary.get(f"tune_flat_maxn_a{a}")
    if s:
        tx.append(a); ty.append(100 * s["win"]); te[0].append(100 * (s["win"] - s["lo"])); te[1].append(100 * (s["hi"] - s["win"]))
style(a2)
ref = summary.get("tune_flat_pips")
if ref:
    a2.axhspan(100 * ref["lo"], 100 * ref["hi"], color="#f0f0f0")
    a2.axhline(100 * ref["win"], color=INK2, linewidth=0.8)
    a2.text(17.5, 100 * ref["win"] - 2.2, "most pips", color=INK2, va="center", fontsize=8)
if tx:
    a2.errorbar(tx, ty, yerr=te, color=SERIES["base"], linewidth=2, marker="o", markersize=5, markeredgecolor="white", markeredgewidth=1.2, elinewidth=1)
orig = summary.get("tune_orig_maxn")
if orig:
    a2.text(2.2, 100 * orig["win"], f"as specified: {100*orig['win']:.0f}%", color=INK2, fontsize=8, va="center")
    a2.plot([2], [100 * orig["win"]], marker="x", color=INK2, markersize=5)
a2.set_xscale("log", base=2)
a2.set_xticks([2, 4, 8, 16])
a2.set_xticklabels(["2", "4", "8", "16"])
a2.set_xlim(1.6, 26)
a2.set_ylim(8, 40)
a2.set_xlabel("weight α on opening production")
a2.set_ylabel("win rate (%)")
a2.set_title("Tuning (vs 3 greedy, tuning seeds)", fontsize=9, color=INK, loc="left")
fig.tight_layout()
fig.savefig(f"{FIG}/opening.svg")
plt.close(fig)
print(json.dumps({k: round(v["win"], 3) for k, v in summary.items() if "win" in v}, indent=0))

# pooled over the three opponent types, paired bootstrap of the win-rate change against N=0
import random
random.seed(7)
pooled = {}
base_rows = {}
for opp in ["base", "greedy", "mpc1"]:
    r = load(f"sweep_{opp}_N0")
    if r:
        for x in r:
            base_rows[(opp, x["seed"], x["seat"])] = (x["winner"] == x["seat"], x["vp"])
for N in range(9):
    pairs = []
    for opp in ["base", "greedy", "mpc1"]:
        r = load(f"sweep_{opp}_N{N}")
        if not r:
            continue
        for x in r:
            k = (opp, x["seed"], x["seat"])
            if k in base_rows:
                pairs.append((float(x["winner"] == x["seat"]) - base_rows[k][0], x["vp"] - base_rows[k][1], float(x["winner"] == x["seat"])))
    if len(pairs) < 500:
        continue
    n = len(pairs)
    dw = sum(p[0] for p in pairs) / n
    dv = sum(p[1] for p in pairs) / n
    boots = []
    for _ in range(2000):
        smp = [pairs[random.randrange(n)] for _ in range(n)]
        boots.append(sum(p[0] for p in smp) / n)
    boots.sort()
    pooled[N] = dict(games=n, win=sum(p[2] for p in pairs) / n, d_win=dw, d_lo=boots[50], d_hi=boots[1949], d_vp=dv)
summary["pooled"] = pooled
json.dump(summary, open("./report/summary.json", "w"), indent=1)
for N, v in pooled.items():
    print(N, {k: round(x, 3) for k, x in v.items()})
