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

    fig, axes = plt.subplots(2, 1, figsize=(7, 7))
    bars(axes[0], [
        ("Max point gap", find(experiment="cost", cost="points")),
        ("Points + position", find(experiment="lookahead", lookahead=1)),
        ("+ Longest Road", find(experiment="cost", cost="longestRoad")),
        ("Just win", find(experiment="cost", cost="justWin")),
        ("Averaged dice rolls (8)", find(experiment="cost", dice="sampled")),
        ("Trading off", find(experiment="cost", trading="off")),
    ], 25, "Cost and model choices, lookahead 1, vs 3 scripted")
    bars(axes[1], [
        ("N=1 vs scripted", find(experiment="duel", lookahead=1, opponents="scripted")),
        ("N=2 vs scripted", find(experiment="duel", lookahead=2, opponents="scripted")),
        ("N=1 vs greedy", find(experiment="duel", lookahead=1, opponents="greedy")),
    ], 50, "One against one")
    fig.tight_layout()
    pdf.savefig(fig)
    plt.close(fig)

    # Blue's model of the opponents (rows) against the real opponents (columns)
    kinds = ["scripted", "greedy", "mpc"]
    fig, ax = plt.subplots(figsize=(7, 5))
    grid = [[find(experiment="model", model=m, opponents=o) for o in kinds] for m in kinds]
    values = [[r["win_percent"] if r else float("nan") for r in row] for row in grid]
    ax.imshow(values, cmap="Blues", vmin=0, vmax=100)
    for i, row in enumerate(grid):
        for j, r in enumerate(row):
            if r:
                dark = r["win_percent"] > 55
                ax.text(j, i, "%.0f%%\n[%.0f, %.0f]\nn=%d" % (r["win_percent"], r["low_95"], r["high_95"], r["games"]),
                        ha="center", va="center", fontsize=9, color="white" if dark else "black")
    ax.set_xticks(range(3))
    ax.set_xticklabels(["3 scripted", "3 greedy", "3 MPC"])
    ax.set_yticks(range(3))
    ax.set_yticklabels(["scripted", "greedy", "MPC"])
    ax.set_xlabel("actual opponents")
    ax.set_ylabel("Blue's model of the opponents")
    ax.set_title("Blue win rate, lookahead 1, 95% interval (chance = 25%)", loc="left", fontsize=11)
    for side in ax.spines.values():
        side.set_visible(False)
    fig.tight_layout()
    pdf.savefig(fig)
    plt.close(fig)
