"""Gera tabelas e figuras em bench/results/ a partir dos resultados brutos."""
import glob
import re
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import pandas as pd

RESULTS = Path(__file__).resolve().parent / "results"
TABLES = RESULTS / "tabelas"
FIGS = RESULTS / "figuras"
TABLES.mkdir(parents=True, exist_ok=True)
FIGS.mkdir(parents=True, exist_ok=True)

SERIES = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100"]
SURFACE, INK, INK2, GRID = "#fcfcfb", "#0b0b0b", "#52514e", "#e4e3df"

plt.rcParams.update({
    "figure.facecolor": SURFACE, "axes.facecolor": SURFACE, "savefig.facecolor": SURFACE,
    "font.family": "DejaVu Sans", "font.size": 10,
    "axes.edgecolor": GRID, "axes.labelcolor": INK2, "axes.titlecolor": INK,
    "axes.spines.top": False, "axes.spines.right": False,
    "axes.grid": True, "axes.axisbelow": True, "grid.color": GRID, "grid.linewidth": 0.8,
    "xtick.color": INK2, "ytick.color": INK2, "legend.frameon": False,
    "lines.linewidth": 2, "lines.markersize": 6,
})


def save(fig, name):
    for ext in ("png", "pdf"):
        fig.savefig(FIGS / f"{name}.{ext}", dpi=200, bbox_inches="tight")
    plt.close(fig)


files = sorted(glob.glob(str(RESULTS / "raw" / "load-period*.csv")))
if not files:
    raise SystemExit("nenhum CSV de carga em bench/results/raw/")
df = pd.concat([pd.read_csv(f) for f in files], ignore_index=True)
df["period"] = df["label"].str.extract(r"period(\d+)s").astype(int)
df["transport"] = df["label"].str.extract(r"-(ws|http)$")[0].fillna("http")
ok = df[df["t_observed"].notna() & (df["error"].isna() | (df["error"] == ""))].copy()
ok["latency"] = (ok["t_observed"] - ok["t_submit"]) / 1000

rows = []
for (transport, period, direction, rate), g in df.groupby(["transport", "period", "direction", "rate"]):
    done = ok[(ok.transport == transport) & (ok.period == period) & (ok.direction == direction) & (ok.rate == rate)]
    span = (done["t_observed"].max() - g["t_submit"].min()) / 1000 if len(done) else float("nan")
    rows.append({
        "transporte": transport, "periodo_bloco_s": period, "direcao": direction, "taxa_envio_tps": rate,
        "enviadas": len(g), "concluidas": len(done),
        "vazao_tps": round(len(done) / span, 2) if len(done) else 0,
        "lat_media_s": round(done["latency"].mean(), 2), "lat_p50_s": round(done["latency"].median(), 2),
        "lat_p95_s": round(done["latency"].quantile(0.95), 2), "lat_max_s": round(done["latency"].max(), 2),
    })
e2e_all = pd.DataFrame(rows).sort_values(["transporte", "direcao", "periodo_bloco_s", "taxa_envio_tps"])
e2e_all.to_csv(TABLES / "ponta_a_ponta.csv", index=False)
MAIN = "ws" if (e2e_all.transporte == "ws").any() else "http"
e2e = e2e_all[e2e_all.transporte == MAIN]

def seg(a, b):
    return ((ok[b] - ok[a]) / 1000).clip(lower=0)

ida = ok.direction == "ida"
ok.loc[ida, "s1"] = seg("t_submit", "t_detected")[ida]
ok.loc[ida, "s2"] = seg("t_detected", "t_dest_sent")[ida]
ok.loc[ida, "s3"] = seg("t_dest_sent", "t_observed")[ida]
volta = ok.direction == "volta"
ok.loc[volta, "s1"] = seg("t_submit", "t_detected")[volta]
ok.loc[volta, "s2"] = seg("t_detected", "t_burn_confirmed")[volta]
ok.loc[volta, "s3"] = seg("t_burn_confirmed", "t_observed")[volta]
STAGES = {
    "ida": ["Fabric (lock até detecção)", "Ponte (verificação e envio)", "Ethereum (inclusão do mint)"],
    "volta": ["Ethereum (pedido até detecção)", "Ponte: burn no Ethereum", "Ponte: unlock no Fabric"],
}
decomp_all = ok.groupby(["transport", "direction", "period", "rate"])[["s1", "s2", "s3"]].mean().round(2).reset_index()
decomp_all.to_csv(TABLES / "decomposicao.csv", index=False)
decomp = decomp_all[decomp_all.transport == MAIN]

gas = ok[ok.transport == MAIN].groupby("direction").agg(
    gas_ponte_medio=("bridge_gas", "mean"), gas_usuario_medio=("source_gas", "mean")).round(0)
gas.to_csv(TABLES / "gas.csv")

base_rows, period, section = [], None, None
for log in sorted(glob.glob(str(RESULTS / "experiments-*.log"))):
    for line in open(log, encoding="utf-8", errors="ignore"):
        if m := re.search(r"período de bloco Ethereum = (\d+)s", line):
            period = int(m.group(1))
        elif "==> Caliper Fabric" in line:
            section = "Fabric"
        elif "==> Caliper Ethereum" in line:
            section = "Ethereum"
        elif "==> Ponte" in line:
            section = None
        elif section and (m := re.match(r"\|\s*([a-z-]+-\d+tps)\s*\|" + r"\s*([\d.]+)\s*\|" * 7, line)):
            name, *vals = m.groups()
            base_rows.append({
                "rede": section, "periodo_bloco_s": period if section == "Ethereum" else None,
                "rodada": name, "sucesso": int(vals[0]), "falha": int(vals[1]), "taxa_envio_tps": float(vals[2]),
                "lat_max_s": float(vals[3]), "lat_min_s": float(vals[4]), "lat_media_s": float(vals[5]),
                "vazao_tps": float(vals[6]),
            })
base = pd.DataFrame(base_rows).drop_duplicates(subset=["rede", "periodo_bloco_s", "rodada"])
if not base.empty:
    base.to_csv(TABLES / "linhas_de_base.csv", index=False)

over_rows = []
if not base.empty:
    for _, r in e2e[e2e.direcao == "ida"].iterrows():
        rate, per = r.taxa_envio_tps, r.periodo_bloco_s
        f = base[(base.rede == "Fabric") & (base.rodada == f"lock-asset-{rate}tps")]
        e = base[(base.rede == "Ethereum") & (base.periodo_bloco_s == per) & (base.rodada == f"mint-{rate}tps")]
        if len(f) and len(e):
            soma = f.lat_media_s.iloc[0] + e.lat_media_s.iloc[0]
            s2 = decomp[(decomp.direction == "ida") & (decomp.period == per) & (decomp.rate == rate)].s2
            over_rows.append({
                "periodo_bloco_s": per, "taxa_envio_tps": rate, "lat_ponta_a_ponta_s": r.lat_media_s,
                "ponte_medida_direta_s": float(s2.iloc[0]) if len(s2) else None,
                "lock_fabric_s": f.lat_media_s.iloc[0], "mint_ethereum_s": e.lat_media_s.iloc[0],
                "soma_linhas_de_base_s": round(soma, 2), "sobrecarga_s": round(r.lat_media_s - soma, 2),
                "sobrecarga_pct": round(100 * (r.lat_media_s - soma) / soma, 1),
            })
overhead = pd.DataFrame(over_rows)
if not overhead.empty:
    overhead.to_csv(TABLES / "sobrecarga.csv", index=False)

periods = sorted(e2e.periodo_bloco_s.unique())
color_of = {p: SERIES[i] for i, p in enumerate(periods)}

fig, axes = plt.subplots(1, 2, figsize=(9, 3.4))
for ax, direction, title in zip(axes, ["ida", "volta"], ["Ida (Fabric → Ethereum)", "Volta (Ethereum → Fabric)"]):
    for p in periods:
        d = e2e[(e2e.direcao == direction) & (e2e.periodo_bloco_s == p)]
        ax.plot(d.taxa_envio_tps, d.lat_media_s, marker="o", color=color_of[p], label=f"bloco de {p} s")
        ax.fill_between(d.taxa_envio_tps, d.lat_p50_s, d.lat_p95_s, color=color_of[p], alpha=0.12, linewidth=0)
        last = d.iloc[-1]
        ax.annotate(f"{last.lat_media_s:.1f} s", (last.taxa_envio_tps, last.lat_media_s),
                    xytext=(6, 0), textcoords="offset points", va="center", color=INK2, fontsize=9)
    ax.set_title(title, loc="left", fontsize=10)
    ax.set_xlabel("taxa de envio (TPS)")
    ax.set_xticks(sorted(e2e.taxa_envio_tps.unique()))
    ax.set_ylim(bottom=0)
axes[0].set_ylabel("latência média (s)")
axes[0].legend(loc="upper left")
fig.suptitle("Latência ponta-a-ponta da ponte (faixa: p50–p95)", x=0.01, ha="left", fontsize=11, color=INK)
fig.tight_layout()
save(fig, "latencia_ponta_a_ponta")

fig, axes = plt.subplots(1, 2, figsize=(9, 3.4), sharey=True)
top = e2e.taxa_envio_tps.max()
for ax, direction, title in zip(axes, ["ida", "volta"], ["Ida (Fabric → Ethereum)", "Volta (Ethereum → Fabric)"]):
    ax.plot([0, top], [0, top], color=INK2, linewidth=1, linestyle=(0, (4, 3)), label="vazão = taxa de envio")
    for p in periods:
        d = e2e[(e2e.direcao == direction) & (e2e.periodo_bloco_s == p)]
        ax.plot(d.taxa_envio_tps, d.vazao_tps, marker="o", color=color_of[p], label=f"bloco de {p} s")
    ax.set_title(title, loc="left", fontsize=10)
    ax.set_xlabel("taxa de envio (TPS)")
    ax.set_xticks([0] + sorted(e2e.taxa_envio_tps.unique()))
    ax.set_yticks([0] + sorted(e2e.taxa_envio_tps.unique()))
    ax.set_xlim(0, top * 1.05)
    ax.set_ylim(0, top * 1.05)
axes[0].set_ylabel("vazão (TPS)")
axes[0].legend(loc="upper left")
fig.suptitle("Vazão efetiva ponta-a-ponta (lotes de 100 travessias)", x=0.01, ha="left", fontsize=11, color=INK)
fig.tight_layout()
save(fig, "vazao_ponta_a_ponta")

for direction in ["ida", "volta"]:
    fig, axes = plt.subplots(1, len(periods), figsize=(4.6 * len(periods), 3.6), squeeze=False, sharey=True)
    for ax, p in zip(axes[0], periods):
        d = decomp[(decomp.direction == direction) & (decomp.period == p)].sort_values("rate")
        x = range(len(d))
        bottom = [0.0] * len(d)
        for i, col in enumerate(["s1", "s2", "s3"]):
            vals = d[col].tolist()
            ax.bar(x, vals, bottom=bottom, width=0.6, color=SERIES[i], edgecolor=SURFACE, linewidth=1.5,
                   label=STAGES[direction][i])
            for xi, (v, b) in enumerate(zip(vals, bottom)):
                if v >= 0.6:
                    ax.text(xi, b + v / 2, f"{v:.1f}", ha="center", va="center", fontsize=8, color=INK)
            bottom = [b + v for b, v in zip(bottom, vals)]
        ax.set_xticks(list(x), [f"{r:g}" for r in d.rate])
        ax.set_xlabel("taxa de envio (TPS)")
        ax.set_title(f"bloco Ethereum de {p} s", loc="left", fontsize=10)
        ax.grid(axis="x", visible=False)
    axes[0][0].set_ylabel("latência média (s)")
    handles, labels = axes[0][0].get_legend_handles_labels()
    fig.legend(handles, labels, loc="lower center", ncol=3, bbox_to_anchor=(0.5, -0.06), fontsize=9)
    nome = "Ida (Fabric → Ethereum)" if direction == "ida" else "Volta (Ethereum → Fabric)"
    fig.suptitle(f"Decomposição da latência — {nome}", x=0.01, ha="left", fontsize=11, color=INK)
    fig.tight_layout()
    save(fig, f"decomposicao_{direction}")

if e2e_all.transporte.nunique() > 1:
    fig, ax = plt.subplots(figsize=(5.6, 3.4))
    for p in periods:
        for transport, style, nome in [("ws", "-", "subscrição (WS)"), ("http", (0, (4, 3)), "polling HTTP 5 s")]:
            d = e2e_all[(e2e_all.transporte == transport) & (e2e_all.direcao == "volta") & (e2e_all.periodo_bloco_s == p)]
            ax.plot(d.taxa_envio_tps, d.lat_media_s, marker="o", color=color_of[p], linestyle=style,
                    label=f"bloco de {p} s, {nome}")
    ax.set_xlabel("taxa de envio (TPS)")
    ax.set_xticks(sorted(e2e_all.taxa_envio_tps.unique()))
    ax.set_ylabel("latência média da volta (s)")
    ax.set_ylim(bottom=0)
    ax.legend(loc="upper left", fontsize=8)
    ax.set_title("Volta: efeito da forma de observação do Ethereum", loc="left", fontsize=11)
    fig.tight_layout()
    save(fig, "transporte_volta")

def md(t: pd.DataFrame) -> str:
    cols = list(t.columns)
    out = ["| " + " | ".join(map(str, cols)) + " |", "|" + "---|" * len(cols)]
    out += ["| " + " | ".join("" if pd.isna(v) else str(v) for v in r) + " |" for r in t.itertuples(index=False)]
    return "\n".join(out)


parts = ["# Resultados dos experimentos\n", "Gerado por `bench/analyze.py`.\n",
         f"Configuração principal das figuras: transporte `{MAIN}` do conector Ethereum na ponte.\n",
         "## Ponta-a-ponta (gerador de carga)\n", md(e2e_all), "\n",
         "## Decomposição média por etapa (s)\n",
         "Ida: s1 = Fabric (envio do lock → detecção pela ponte), s2 = ponte (verificação e envio do mint), "
         "s3 = Ethereum (inclusão do mint, até a observação pelo cliente). Volta: s1 = Ethereum (requestReturn → "
         "detecção), s2 = burn, s3 = unlock no Fabric (até a observação). s1+s2+s3 = latência média.\n", md(decomp_all), "\n",
         "## Gas médio por operação\n", md(gas.reset_index()), "\n"]
if not base.empty:
    parts += ["## Linhas de base (Caliper)\n", md(base), "\n"]
if not overhead.empty:
    parts += ["## Sobrecarga da ponte na ida\n",
              "`ponte_medida_direta_s` = etapa s2 (detecção → envio do mint), medida pela própria ponte; "
              "`sobrecarga_s` = ponta-a-ponta − (LockAsset + mint das linhas de base), sensível à fase do bloco.\n",
              md(overhead), "\n"]
micro = RESULTS / "micro-read.jsonl"
if micro.exists():
    m = pd.read_json(micro, lines=True)
    m.to_csv(TABLES / "leitura_fabric.csv", index=False)
    parts += ["## Custo de uma leitura no Fabric (`bench/micro-read.sh`)\n", md(m), "\n"]
(RESULTS / "RESULTADOS.md").write_text("\n".join(parts), encoding="utf-8")
print(f"Tabelas em {TABLES}\nFiguras em {FIGS}\nRelatório em {RESULTS / 'RESULTADOS.md'}")
