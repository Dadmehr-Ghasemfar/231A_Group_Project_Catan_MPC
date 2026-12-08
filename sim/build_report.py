"""Build the minimal PDF report from report/summary.json and report/fig/*.svg."""
import json, os, re, asyncio
from playwright.async_api import async_playwright

R = "./report"
S = json.load(open(f"{R}/summary.json"))
NOTES = json.load(open(f"{R}/notes.json"))


def svg(name):
    text = open(f"{R}/fig/{name}.svg").read()
    text = re.sub(r"<\?xml[^>]*\?>", "", text)
    text = re.sub(r"<!DOCTYPE[^>]*>", "", text)
    return text


def pct(key):
    s = S.get(key)
    return f"{100*s['win']:.0f}%" if s else "–"


def ms(x):
    if x < 1:
        return f"{x:.2f} ms"
    if x < 1000:
        return f"{x:.0f} ms"
    return f"{x/1000:.1f} s"


rows = []
for N in range(9):
    cells = [f"<td>{N}</td>"]
    moves_ms = []
    for opp in ["base", "greedy", "mpc1"]:
        s = S.get(f"sweep_{opp}_N{N}")
        if s:
            cells.append(f"<td>{100*s['win']:.0f}% <span class='ci'>[{100*s['lo']:.0f}–{100*s['hi']:.0f}]</span></td>")
            moves_ms.append(s["ms"])
        else:
            cells.append("<td>–</td>")
    cells.append(f"<td>{ms(sum(moves_ms)/len(moves_ms)) if moves_ms else '–'}</td>")
    rows.append("<tr>" + "".join(cells) + "</tr>")

findings = "".join(f"<li>{f}</li>" for f in NOTES["findings"])
method = "".join(f"<li>{f}</li>" for f in NOTES["method"])

html = f"""<!doctype html><html><head><meta charset="utf-8"><style>
@page {{ size: Letter; margin: 0.7in 0.75in; }}
body {{ font-family: 'DejaVu Sans', Helvetica, Arial, sans-serif; color: #191919; font-size: 9.5pt; line-height: 1.4; }}
h1 {{ font-size: 17pt; margin: 0 0 2pt 0; font-weight: 700; }}
.sub {{ color: #666; font-size: 9.5pt; margin-bottom: 14pt; }}
h2 {{ font-size: 10.5pt; margin: 11pt 0 3pt 0; font-weight: 700; }}
p {{ margin: 0 0 6pt 0; }}
ul {{ margin: 0 0 6pt 0; padding-left: 15pt; }}
li {{ margin-bottom: 4pt; }}
.fig {{ margin: 4pt 0 2pt 0; }}
.fig svg {{ width: 100%; height: auto; }}
.cap {{ color: #666; font-size: 8pt; margin-bottom: 4pt; line-height: 1.35; }}
.keep {{ break-inside: avoid; font-size: 8.5pt; }}
.keep li {{ margin-bottom: 2pt; }}
table {{ border-collapse: collapse; font-size: 8.5pt; width: 100%; margin-top: 4pt; }}
th {{ text-align: left; font-weight: 600; color: #666; border-bottom: 1px solid #ccc; padding: 3pt 6pt 3pt 0; }}
td {{ padding: 1.5pt 6pt 1.5pt 0; border-bottom: 1px solid #eee; font-variant-numeric: tabular-nums; }}
.ci {{ color: #999; font-size: 8pt; }}
.page {{ page-break-before: always; }}
</style></head><body>
<h1>Catan as MPC: how far ahead should Blue look?</h1>
<div class="sub">Benchmark of the receding-horizon controller, lookahead N = 0 to 8 &nbsp;·&nbsp; {NOTES['games']} &nbsp;·&nbsp; ME C231A / EE C220B &nbsp;·&nbsp; December 2026</div>

<h2>Findings</h2>
<ul>{findings}</ul>

<h2>Win rate against three kinds of opponents</h2>
<div class="fig">{svg('winrate')}</div>
<div class="cap">{NOTES['cap_winrate']}</div>

<h2>Cost per move</h2>
<div class="fig">{svg('compute')}</div>
<div class="cap">{NOTES['cap_compute']}</div>

<div class="page"></div>
<h2>The opening is now part of the plan</h2>
<p>{NOTES['opening_text']}</p>
<div class="fig">{svg('opening')}</div>
<div class="cap">{NOTES['cap_opening']}</div>

<h2>All numbers</h2>
<table><tr><th>N</th><th>vs 3 scripted</th><th>vs 3 greedy (N=0)</th><th>vs 3 MPC (N=1)</th><th>time per move</th></tr>
{''.join(rows)}</table>
<div class="cap">Blue's win rate with 95% Wilson interval, 200 games per cell. Chance is 25%.</div>

<div class="keep"><h2>How it was run</h2>
<ul>{method}</ul></div>
</body></html>"""
open(f"{R}/report.html", "w").write(html)


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = await b.new_page()
        await pg.goto(f"file://{R}/report.html")
        await pg.pdf(path=f"{R}/catan_mpc_benchmark.pdf", format="Letter", print_background=True,
                     margin=dict(top="0.6in", bottom="0.55in", left="0.75in", right="0.75in"))
        await b.close()

asyncio.run(main())
print("ok")
