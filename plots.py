"""plots.py: turn results.csv into docs/results.pdf (plots only)."""
import csv
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.backends.backend_pdf import PdfPages

rows = list(csv.DictReader(open("results.csv")))
for r in rows:
    for k in ["lookahead", "players", "games", "wins"]:
        r[k] = int(r[k])
    for k in ["win_percent", "low_95", "high_95", "ms_per_move"]:
        r[k] = float(r[k])

BLUE, GRAY = "#257de0", "#666666"
plt.rcParams.update({"font.size": 10, "axes.spines.top": False, "axes.spines.right": False})


def bars(ax, items, chance, title):
    """items: list of (label, row). Horizontal bars with 95% intervals."""
    items = [(label, r) for label, r in items if r]
    for i, (label, r) in enumerate(items):
        y = len(items) - 1 - i
        ax.barh(y, r["win_percent"], color=BLUE, height=0.6)
        ax.plot([r["low_95"], r["high_95"]], [y, y], color="black", lw=1.5)
        ax.text(101, y, "n=%d" % r["games"], va="center", color=GRAY, fontsize=8)
    ax.set_yticks(range(len(items)))
    ax.set_yticklabels([label for label, _ in items][::-1])
    ax.axvline(chance, color=GRAY, ls="--", lw=1)
    ax.set_xlim(0, 100)
    ax.set_xlabel("Blue win rate (%), 95% interval")
    ax.set_title(title, loc="left", fontsize=11)


def find(**want):
    for r in rows:
        if all(str(r[k]) == str(v) for k, v in want.items()):
            return r
    return None


base = dict(cost="position", dice="sampled", trading="on")
with PdfPages("docs/results.pdf") as pdf:
    # lookahead: win rate and time per move
    look = sorted([r for r in rows if r["experiment"] == "lookahead"], key=lambda r: r["lookahead"])
    fig, (a, b) = plt.subplots(2, 1, figsize=(7, 7), sharex=True)
    if look:
        xs = [r["lookahead"] for r in look]
        ys = [r["win_percent"] for r in look]
        err = [[r["win_percent"] - r["low_95"] for r in look], [r["high_95"] - r["win_percent"] for r in look]]
        a.errorbar(xs, ys, yerr=err, color=BLUE, marker="o", lw=2, capsize=4)
        for r in look:
            a.annotate("n=%d" % r["games"], (r["lookahead"], r["high_95"]), textcoords="offset points", xytext=(0, 5), ha="center", fontsize=8, color=GRAY)
        b.plot(xs, [r["ms_per_move"] for r in look], color=BLUE, marker="o", lw=2)
    a.axhline(25, color=GRAY, ls="--", lw=1)
    a.set_ylim(0, 100)
    a.set_ylabel("Blue win rate (%)")
    a.set_title("Lookahead, vs 3 scripted (dashed = chance)", loc="left", fontsize=11)
    b.set_yscale("log")
    b.set_ylabel("ms per move")
    b.set_xlabel("lookahead N (rounds)")
    fig.tight_layout()
    pdf.savefig(fig)
    plt.close(fig)

    fig, axes = plt.subplots(3, 1, figsize=(7, 9))
    bars(axes[0], [
        ("Points only", find(experiment="cost", cost="points")),
        ("Points + position", find(experiment="lookahead", lookahead=1)),
        ("+ Longest Road", find(experiment="cost", cost="longestRoad")),
        ("Just win", find(experiment="cost", cost="justWin")),
        ("Expected dice", find(experiment="cost", dice="expected")),
        ("Trading off", find(experiment="cost", trading="off")),
    ], 25, "Cost and model choices, lookahead 1, vs 3 scripted")
    bars(axes[1], [
        ("N=1 vs 3 scripted", find(experiment="lookahead", lookahead=1)),
        ("N=1 vs 3 greedy", find(experiment="opponents", lookahead=1, opponents="greedy")),
        ("N=1 vs 3 MPC", find(experiment="opponents", lookahead=1, opponents="mpc")),
        ("N=2 vs 3 MPC", find(experiment="opponents", lookahead=2, opponents="mpc")),
    ], 25, "Opponents (4 players)")
    bars(axes[2], [
        ("N=1 vs scripted", find(experiment="duel", lookahead=1, opponents="scripted")),
        ("N=2 vs scripted", find(experiment="duel", lookahead=2, opponents="scripted")),
        ("N=1 vs greedy", find(experiment="duel", lookahead=1, opponents="greedy")),
    ], 50, "One against one")
    fig.tight_layout()
    pdf.savefig(fig)
    plt.close(fig)
