"""Gráficos do relatório a partir de analysis/out/runs.csv.

    analysis/.venv/bin/python analysis/plots.py [--runs analysis/out/runs.csv] [--out analysis/out/figures]

Curvas métrica × carga (um painel por cenário; linha = mediana das repetições, faixa = intervalo interquartil),
boxplots da latência p95 por taxa e comparação das métricas independentes de carga.
Identidade das séries nunca só pela cor: marcador diferente (círculo × quadrado), legenda e rótulo direto.
"""

from __future__ import annotations

import argparse
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import pandas as pd  # noqa: E402
from matplotlib.lines import Line2D  # noqa: E402
from matplotlib.patches import Patch  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
SERIES = {  # paleta categórica de referência, slots 1 e 2 (validada para CVD)
    "monolith": {"label": "Monólito modular", "color": "#257de0", "marker": "o"},
    "microservices": {"label": "Microsserviços", "color": "#f47230", "marker": "s"},
}
SCENARIO_LABEL = {"browse": "Navegação", "checkout": "Checkout", "mixed": "Misto 70/20/10"}
TEXT, TEXT_2, GRID = "#191919", "#666666", "#e6e6e6"

plt.rcParams.update(
    {
        "figure.dpi": 150,
        "font.size": 9,
        "text.color": TEXT,
        "axes.labelcolor": TEXT_2,
        "axes.edgecolor": GRID,
        "axes.linewidth": 1,
        "axes.grid": True,
        "axes.axisbelow": True,
        "grid.color": GRID,
        "grid.linewidth": 1,
        "grid.linestyle": "-",
        "xtick.color": TEXT_2,
        "ytick.color": TEXT_2,
        "axes.spines.top": False,
        "axes.spines.right": False,
        "legend.frameon": False,
    }
)


def legend(fig, kind: str) -> None:
    """Legenda fixa com as duas séries, mesmo quando um painel não tem dados de uma delas."""
    if kind == "line":
        handles = [Line2D([], [], color=s["color"], marker=s["marker"], linewidth=2, markersize=6,
                          markeredgecolor="white", label=s["label"]) for s in SERIES.values()]
    else:
        handles = [Patch(facecolor="white", edgecolor=s["color"], linewidth=1.5, label=s["label"]) for s in SERIES.values()]
    fig.legend(handles=handles, loc="upper right", ncol=2, fontsize=8)


def summary(runs: pd.DataFrame, col: str) -> pd.DataFrame:
    g = runs.groupby(["scenario", "arch", "rate"])[col]
    return pd.DataFrame({"med": g.median(), "q1": g.quantile(0.25), "q3": g.quantile(0.75)}).reset_index()


def metric_vs_rate(runs: pd.DataFrame, col: str, ylabel: str, title: str, path: Path, scenarios=None,
                   identity: bool = False) -> None:
    if col not in runs or runs[col].dropna().empty:
        return
    scenarios = [s for s in (scenarios or SCENARIO_LABEL) if s in set(runs["scenario"])]
    data = summary(runs.dropna(subset=[col]), col)
    fig, axes = plt.subplots(1, len(scenarios), figsize=(3.6 * len(scenarios), 3.2), squeeze=False)
    for ax, scenario in zip(axes[0], scenarios):
        sub = data[data["scenario"] == scenario]
        if identity:  # referência y = x (vazão oferecida)
            rates = sorted(sub["rate"].unique())
            ax.plot(rates, rates, color="#bdbdbd", linewidth=1, zorder=1)
        for arch, style in SERIES.items():
            s = sub[sub["arch"] == arch].sort_values("rate")
            if s.empty:
                continue
            ax.fill_between(s["rate"], s["q1"], s["q3"], color=style["color"], alpha=0.15, linewidth=0)
            ax.plot(s["rate"], s["med"], color=style["color"], linewidth=2, marker=style["marker"], markersize=6,
                    markeredgecolor="white", markeredgewidth=1.5, label=style["label"], zorder=3)
            last = s.iloc[-1]
            ax.annotate(style["label"], (last["rate"], last["med"]), xytext=(4, 0), textcoords="offset points",
                        fontsize=7, color=TEXT_2, va="center")
        ax.set_title(SCENARIO_LABEL[scenario], fontsize=9, color=TEXT, loc="left")
        ax.set_xlabel("Taxa oferecida (iterações/s)")
        ax.set_xticks(sorted(sub["rate"].unique()))
        ax.set_ylim(bottom=0)
        ax.margins(x=0.15)
    axes[0][0].set_ylabel(ylabel)
    legend(fig, "line")
    fig.suptitle(title, x=0.01, ha="left", fontsize=10, color=TEXT)
    fig.tight_layout(rect=(0, 0, 1, 0.92))
    fig.savefig(path)
    plt.close(fig)


def boxplots(runs: pd.DataFrame, col: str, ylabel: str, path: Path) -> None:
    scenarios = [s for s in SCENARIO_LABEL if s in set(runs["scenario"])]
    fig, axes = plt.subplots(1, len(scenarios), figsize=(3.6 * len(scenarios), 3.2), squeeze=False)
    for ax, scenario in zip(axes[0], scenarios):
        sub = runs[runs["scenario"] == scenario]
        rates = sorted(sub["rate"].unique())
        for i, (arch, style) in enumerate(SERIES.items()):
            values = [sub[(sub["arch"] == arch) & (sub["rate"] == r)][col].dropna() for r in rates]
            positions = [j + (i - 0.5) * 0.36 for j in range(len(rates))]
            ax.boxplot(values, positions=positions, widths=0.3, patch_artist=True, showfliers=True,
                            medianprops={"color": style["color"], "linewidth": 2},
                            boxprops={"facecolor": "white", "edgecolor": style["color"], "linewidth": 1.5},
                            whiskerprops={"color": style["color"]}, capprops={"color": style["color"]},
                            flierprops={"marker": style["marker"], "markeredgecolor": style["color"], "markersize": 4})
        ax.set_xticks(range(len(rates)), [str(r) for r in rates])
        ax.set_title(SCENARIO_LABEL[scenario], fontsize=9, color=TEXT, loc="left")
        ax.set_xlabel("Taxa oferecida (iterações/s)")
        ax.set_ylim(bottom=0)
    axes[0][0].set_ylabel(ylabel)
    legend(fig, "box")
    fig.suptitle(f"Distribuição entre repetições: {ylabel}", x=0.01, ha="left", fontsize=10, color=TEXT)
    fig.tight_layout(rect=(0, 0, 1, 0.92))
    fig.savefig(path)
    plt.close(fig)


def global_metrics(runs: pd.DataFrame, path: Path) -> None:
    """Uma figura por medida (escalas diferentes não dividem eixo)."""
    metrics = [("startup_s", "Inicialização da camada de app (s)"), ("mem_app_idle_mb", "Memória ociosa da camada de app (MB)")]
    metrics = [m for m in metrics if m[0] in runs]
    fig, axes = plt.subplots(1, len(metrics), figsize=(3.4 * len(metrics), 3.0), squeeze=False)
    for ax, (col, label) in zip(axes[0], metrics):
        for i, (arch, style) in enumerate(SERIES.items()):
            v = runs.loc[runs["arch"] == arch, col].dropna()
            ax.boxplot([v], positions=[i], widths=0.5, patch_artist=True,
                       medianprops={"color": style["color"], "linewidth": 2},
                       boxprops={"facecolor": "white", "edgecolor": style["color"], "linewidth": 1.5},
                       whiskerprops={"color": style["color"]}, capprops={"color": style["color"]},
                       flierprops={"marker": style["marker"], "markeredgecolor": style["color"], "markersize": 4})
            if len(v):
                ax.annotate(f"mediana {v.median():.3g}", (i + 0.27, v.median()), xytext=(3, 0),
                            textcoords="offset points", fontsize=7, color=TEXT_2, va="center")
        ax.set_xticks([0, 1], [s["label"] for s in SERIES.values()])
        ax.set_xlim(-0.5, 1.9)
        ax.set_title(label, fontsize=9, color=TEXT, loc="left")
        ax.set_ylim(bottom=0)
    fig.tight_layout()
    fig.savefig(path)
    plt.close(fig)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--runs", type=Path, default=ROOT / "analysis" / "out" / "runs.csv")
    parser.add_argument("--out", type=Path, default=ROOT / "analysis" / "out" / "figures")
    args = parser.parse_args()
    runs = pd.read_csv(args.runs)
    args.out.mkdir(parents=True, exist_ok=True)

    metric_vs_rate(runs, "lat_p95_ms", "Latência p95 (ms)", "Latência p95 × carga", args.out / "latencia_p95.png")
    metric_vs_rate(runs, "lat_p99_ms", "Latência p99 (ms)", "Latência p99 × carga", args.out / "latencia_p99.png")
    metric_vs_rate(runs, "throughput_rps", "Vazão atingida (req/s)", "Vazão atingida × carga oferecida (cinza: y = x)",
                   args.out / "vazao.png", identity=True)
    metric_vs_rate(runs, "cpu_app_cores", "CPU (núcleos, de 4)", "CPU da camada de aplicação × carga",
                   args.out / "cpu_app.png")
    metric_vs_rate(runs, "cpu_total_cores", "CPU (núcleos)", "CPU total (app + PostgreSQL + NGINX + RabbitMQ) × carga",
                   args.out / "cpu_total.png")
    metric_vs_rate(runs, "mem_app_mean_mb", "Memória média (MB)", "Memória da camada de aplicação × carga",
                   args.out / "memoria_app.png")
    metric_vs_rate(runs, "consistency_p95_ms", "Tempo p95 (ms)", "Tempo até consistência (pedido → pagamento aplicado)",
                   args.out / "consistencia_p95.png", scenarios=["checkout", "mixed"])
    boxplots(runs, "lat_p95_ms", "Latência p95 (ms)", args.out / "boxplot_latencia_p95.png")
    global_metrics(runs, args.out / "inicializacao_memoria_ociosa.png")
    print(f"figuras em {args.out}")


if __name__ == "__main__":
    main()
