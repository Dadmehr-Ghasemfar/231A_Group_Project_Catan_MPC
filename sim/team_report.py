"""Team-design addendum: formulation page plus benchmark page, printed to PDF."""
import math, os, re, asyncio, json
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from playwright.async_api import async_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
RES = os.path.join(HERE, "results_team")
OUT = os.path.join(HERE, "team_report")
os.makedirs(OUT, exist_ok=True)
INK, INK2, GRID = "#191919", "#666666", "#e6e6e6"
BLUE, LIGHT = "#257de0", "#9fc3ee"
plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 9, "axes.edgecolor": INK2, "axes.labelcolor": INK2,
                     "xtick.color": INK2, "ytick.color": INK2, "axes.spines.top": False, "axes.spines.right": False,
                     "axes.linewidth": 0.8, "svg.fonttype": "none"})


def stats(name):
    n = w = 0
    vp = 0
    for line in open(os.path.join(RES, name + ".txt")):
        f = line.split()
        n += 1
        w += int(f[2]) == int(f[1])
        vp += int(f[4])
    p = w / n
    z = 1.96
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return dict(n=n, win=100 * p, lo=100 * (c - h), hi=100 * (c + h), vp=vp / n)


ladder = [("team", "Team design", "team_N1"),
          ("cost", "+ value-function cost", "vfcost_expected_teamrobber"),
          ("rob", "+ value-based robber, discards", "vfcost_expected"),
          ("dice", "+ sampled dice = current design", "current")]
S = {}
for _, _, key in ladder:
    for p in ("p4", "p2"):
        S[f"{p}_{key}"] = stats(f"{p}_{key}")
for key in ["team_N2", "team_N4", "team_N8", "team_wide_N4", "team_abs_N1", "current_abs", "current_vs_team"]:
    for p in ("p4", "p2"):
        path = os.path.join(RES, f"{p}_{key}.txt")
        if os.path.exists(path):
            S[f"{p}_{key}"] = stats(f"{p}_{key}")
json.dump(S, open(os.path.join(OUT, "summary.json"), "w"), indent=1)

# Figure 1: one change at a time, team design to current design
fig, axes = plt.subplots(1, 2, figsize=(6.8, 2.2), sharey=True)
for ax, (p, title, chance, xmax) in zip(axes, [("p4", "4 players: Blue vs 3 scripted", 25, 40), ("p2", "2 players: Blue vs 1 scripted", 50, 60)]):
    ys = list(range(len(ladder)))[::-1]
    for y, (tag, label, key) in zip(ys, ladder):
        s = S[f"{p}_{key}"]
        col = BLUE if tag in ("team", "dice") else LIGHT
        ax.barh(y, s["win"], height=0.62, color=col)
        ax.plot([s["lo"], s["hi"]], [y, y], color=INK2, linewidth=1)
        ax.text(1.2, y, f"{s['win']:.0f}%", va="center", color="white", fontsize=8, fontweight="bold")
    ax.axvline(chance, color=INK2, linewidth=0.8, linestyle=(0, (3, 3)))
    ax.set_xlim(0, xmax)
    ax.set_title(title, fontsize=9, color=INK, loc="left")
    ax.set_xlabel("Blue win rate (%)")
    ax.tick_params(length=0)
    ax.grid(axis="x", color=GRID, linewidth=0.6)
    ax.set_axisbelow(True)
axes[0].set_yticks(list(range(len(ladder)))[::-1])
axes[0].set_yticklabels([l for _, l, _ in ladder], color=INK)
fig.tight_layout()
fig.savefig(os.path.join(OUT, "ladder.svg"))
plt.close(fig)

# Figure 2: horizon helps a points-only cost a little
fig, ax = plt.subplots(figsize=(3.3, 1.9))
xs = [1, 2, 4, 8]
keys = ["team_N1", "team_N2", "team_N4", "team_N8"]
ys = [S[f"p4_{k}"]["win"] for k in keys]
lo = [S[f"p4_{k}"]["win"] - S[f"p4_{k}"]["lo"] for k in keys]
hi = [S[f"p4_{k}"]["hi"] - S[f"p4_{k}"]["win"] for k in keys]
ax.grid(axis="y", color=GRID, linewidth=0.6)
ax.set_axisbelow(True)
ax.axhline(S["p4_current"]["win"], color=BLUE, linewidth=1, linestyle=(0, (3, 3)))
ax.text(0.9, S["p4_current"]["win"] + 1.2, "current design, N=1", color=INK2, fontsize=7.5, va="bottom")
ax.errorbar(xs, ys, yerr=[lo, hi], color=BLUE, linewidth=2, marker="o", markersize=5, markeredgecolor="white", markeredgewidth=1.2, elinewidth=1)
ax.set_xscale("log", base=2)
ax.set_xticks(xs)
ax.set_xticklabels([str(x) for x in xs])
ax.set_xlim(0.8, 22)
ax.set_ylim(0, 32)
ax.set_xlabel("team design lookahead N")
ax.set_ylabel("win rate (%)")
ax.tick_params(length=0)
fig.tight_layout()
fig.savefig(os.path.join(OUT, "horizon.svg"))
plt.close(fig)


def svg(name):
    t = open(os.path.join(OUT, name + ".svg")).read()
    t = re.sub(r"<\?xml[^>]*\?>", "", t)
    return re.sub(r"<!DOCTYPE[^>]*>", "", t)


def w(key):
    return f"{S[key]['win']:.0f}%"


html = f"""<!doctype html><html><head><meta charset="utf-8"><style>
body {{ font-family: 'DejaVu Sans', Helvetica, Arial, sans-serif; color: #191919; font-size: 9.3pt; line-height: 1.36; }}
h1 {{ font-size: 16pt; margin: 0 0 2pt 0; }}
.sub {{ color: #666; font-size: 9pt; margin-bottom: 10pt; }}
h2 {{ font-size: 10.5pt; margin: 9pt 0 3pt 0; }}
p {{ margin: 0 0 5pt 0; }}
ul {{ margin: 0 0 5pt 0; padding-left: 15pt; }}
li {{ margin-bottom: 3pt; }}
pre {{ font-family: 'DejaVu Sans Mono', monospace; font-size: 7.7pt; background: #f6f6f6; padding: 6pt 8pt; border-radius: 3pt; margin: 3pt 0 6pt 0; white-space: pre-wrap; line-height: 1.38; }}
.cap {{ color: #666; font-size: 8pt; line-height: 1.35; margin-bottom: 4pt; }}
.fig svg {{ width: 100%; height: auto; }}
.row {{ display: flex; gap: 14pt; align-items: flex-start; }}
.row > div {{ flex: 1; }}
table {{ border-collapse: collapse; font-size: 8pt; width: 100%; }}
th {{ text-align: left; color: #666; font-weight: 600; border-bottom: 1px solid #ccc; padding: 2pt 6pt 2pt 0; }}
td {{ border-bottom: 1px solid #eee; padding: 1.5pt 6pt 1.5pt 0; }}
.page {{ page-break-before: always; }}
</style></head><body>
<h1>Catan as MPC: the team's design</h1>
<div class="sub">The formulation from the 3 December call, built as a second controller and benchmarked against the current one</div>

<h2>State, input, disturbance</h2>
<p>The board layout is a fixed parameter, not state: <b>M</b> ∈ {{0,1}}<sup>19×54</sup> (hex touches corner), <b>Q</b> ∈ {{0,1}}<sup>5×19</sup> (hex makes resource), <b>m</b><sub>d</sub> ∈ {{0,1}}<sup>19</sup> (hexes numbered d).</p>
<pre>state        x_k = ( r_1 … r_P ,  b_1 … b_P ,  e_1 … e_P ,  ρ )
               r_j ∈ ℝ⁵, r_j ≥ 0      cards in hand (whole in play, decimals in prediction)
               b_j ∈ {{0,1,2}}⁵⁴        empty / settlement / city on each corner
               e_j ∈ {{0,1}}⁷²          roads
               ρ   ∈ {{0,1}}¹⁹          robber hex (one-hot)
               VP_j = 1ᵀ b_j + 2·[j holds Longest Road]      (derived, not stored)
               size: 543 for 4 players, 281 for 2
input        u_k = ( Δe, Δb, t )      new roads, settlements/cities, bank trades;  u = 0: save
disturbance  δ_k ∈ {{0,1}}¹¹          dice sum 2…12, one-hot,  p = [1 2 3 4 5 6 5 4 3 2 1]/36
               on a 7: discards, robber move, steal;   u_j (j ≠ i): opponents' plans (strategic)</pre>

<h2>Dynamics</h2>
<pre>r_j(k+1) = r_j(k) + Σ_d δ_k[d] · Q·diag(m_d ⊙ ¬ρ)·M · b_j(k)  −  C·n(u_j) + t_j
b_j(k+1) = b_j(k) + Δb_j          e_j(k+1) = e_j(k) + Δe_j
C = [1 1 0; 1 1 0; 0 1 0; 0 1 2; 0 0 3]   rows wood brick sheep wheat ore; cols road sett. city</pre>
<p>Income is linear in your buildings, but the coefficients depend on the dice and the robber. Written as x<sub>k+1</sub> = A(δ<sub>k</sub>, ρ<sub>k</sub>)·x<sub>k</sub> + B·u<sub>k</sub>, the block of A that maps buildings to cards changes every roll and every robber move. That is the "A changes every frame" point from the call.</p>
<p><b>Team prediction model (expected dice, decimal cards).</b> Replace δ by its mean p, so each corner earns its average income every roll:</p>
<pre>r_j(k+1) = r_j(k) + Q·diag(m̄ ⊙ ¬ρ)·M·b_j − C·n(u_j),        m̄ = Σ_d p_d · m_d
7s:  if 1ᵀr > 7,   r ← r · (1 − (1/6)·⌊1ᵀr/2⌋ / 1ᵀr)              expected discard</pre>

<h2>Constraints, cost, end of game</h2>
<pre>cards       r_j ≥ 0 after spending;  bank ≤ 19 of each resource
pieces      ≤ 5 settlements, ≤ 4 cities, ≤ 15 roads per player
placement   no neighbouring buildings; roads extend own network; settlements touch own road
integers    b ∈ {{0,1,2}}, e ∈ {{0,1}}
cost        "win and make others lose":  J = VP_i(x_N) − max_(j≠i) VP_j(x_N)
            "just win":                  J = VP_i(x_N)
end         game ends when any VP_j ≥ 10;  solve over N rounds, apply u_0, re-solve next turn</pre>

<h2>The two controllers side by side</h2>
<table><tr><th></th><th>Team design</th><th>Current design</th></tr>
<tr><td>Dice in the prediction</td><td>expected value, decimal cards, expected 7 discard</td><td>8 sampled dice sequences, averaged</td></tr>
<tr><td>Cost J</td><td>victory points only (gap to best rival)</td><td>value function V: points + 2·production + spot access + useful cards − overflow penalty (gap to best rival)</td></tr>
<tr><td>Robber and discards</td><td>rob the hex that costs rivals the most cards, steal from the biggest hand; discard spares</td><td>robber and discards chosen by V</td></tr>
<tr><td>Shared</td><td colspan="2">max<sup>n</sup> opponents (each plays its own best plan), up to 8 candidate plans per turn, no player trading, no development cards, opening settlements assigned at random</td></tr>
</table>

<div class="page"></div>
<h1 style="font-size:13pt">Benchmark</h1>
<div class="sub">Opening settlements assigned at random for everyone · Blue rotated through every seat · 600 games per bar · bars are 95% intervals</div>
<h2>Findings</h2>
<ul>
<li><b>The cost function decides almost everything.</b> In 4-player games the team design wins {w('p4_team_N1')}, far below chance (25%). Swapping only its points-only cost for the value function takes it to {w('p4_vfcost_expected_teamrobber')}. With points only, almost every plan ends the horizon on the same score. The controller then cannot tell a good settlement spot from a bad one, or see why a road is worth building, so it mostly saves.</li>
<li><b>The dice model matters a little; the robber rule not at all.</b> Sampled dice beat expected dice by about 3–5 points (4P {w('p4_vfcost_expected')} → {w('p4_current')}, 2P {w('p2_vfcost_expected')} → {w('p2_current')}). Changing the robber and discard rules made no measurable difference.</li>
<li><b>A longer horizon can stand in for a better cost, but only slowly.</b> Looking further ahead lets the points-only controller see production pay off: {w('p4_team_N1')} at N=1 rises to {w('p4_team_N8')} at N=8, and {w('p4_team_wide_N4')} at N=4 with a wider plan search. That is still far short of the value function at N=1. This is the MPC trade-off between a good terminal cost and a long horizon.</li>
<li><b>"Win and make others lose" beats "just win".</b> With the value function, dropping the rival term costs 3 points in 4P ({w('p4_current')} → {w('p4_current_abs')}) and more than halves the win rate in 2P ({w('p2_current')} → {w('p2_current_abs')}). With points only, the two costs play the same.</li>
<li><b>2 players: nobody beats the script.</b> With random openings every controller loses to the scripted player 1-on-1 (current {w('p2_current')}, team {w('p2_team_N1')}; chance 50%). With chosen openings the current N=1 controller reaches 44–47%. Head to head, the current design beats the team design {w('p2_current_vs_team')} of 2-player games. If the group picks 2 players, the value function probably needs retuning for it.</li>
</ul>
<div class="fig">{svg('ladder')}</div>
<div class="cap">One change at a time, from the team design (top) to the current design (bottom), each row adding one change to the row above. The dashed line is chance.</div>
<div class="row"><div class="fig">{svg('horizon')}</div>
<div><p class="cap" style="margin-top:14pt">Team design, 4 players: win rate against lookahead N (B=2 branching for N ≥ 3). The dashed blue line is the current design at N=1. Wider search at N=4 (16 plans, 8 spots per type): {w('p4_team_wide_N4')}.</p>
<p class="cap">Cost per move: team design 0.1 ms at N=1, 2.3 ms at N=8; current design about 4 ms at N=1 (4 players). Expected dice make the tree 8 times smaller than 8 sampled sequences.</p></div></div>
</body></html>"""
open(os.path.join(OUT, "team_report.html"), "w").write(html)


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = await b.new_page()
        await pg.goto("file://" + os.path.join(OUT, "team_report.html"))
        await pg.pdf(path=os.path.join(OUT, "catan_team_design.pdf"), format="Letter", print_background=True,
                     margin=dict(top="0.6in", bottom="0.55in", left="0.75in", right="0.75in"))
        await b.close()

asyncio.run(main())
print("ok")
