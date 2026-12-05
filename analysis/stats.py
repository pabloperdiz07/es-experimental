"""Testes de hipótese: monólito × microsserviços, por cenário e taxa, para cada métrica.

    analysis/.venv/bin/python analysis/stats.py [--runs analysis/out/runs.csv] [--out analysis/out]

Para cada (cenário, taxa, métrica), H0: as distribuições da métrica são iguais nas duas arquiteturas.
  1. Shapiro-Wilk em cada grupo (α = 0,05).
  2. Ambos normais -> t de Welch; senão -> Mann-Whitney U (bilateral).
  3. Tamanho de efeito: Vargha-Delaney A12 = P(micro > mono) + 0,5·P(empate), com as faixas de
     Vargha & Delaney (2000): desprezível < 0,56, pequeno < 0,64, médio < 0,71, grande (simétrico em torno de 0,5).
  4. Correção de Holm sobre todos os testes da família.
  5. IC 95% bootstrap (percentil, semente fixa) da diferença relativa das medianas, micro em relação ao mono.
Métricas independentes de carga (startup, boot, memória ociosa) são testadas com todas as execuções juntas.

Saídas: <out>/tests.csv, <out>/descriptive.csv e <out>/tests.md (tabelas prontas para o relatório).
"""

from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
import pandas as pd
from scipy import stats

ROOT = Path(__file__).resolve().parent.parent
A, B = "monolith", "microservices"
ALPHA = 0.05
BOOTSTRAP = 10_000  # reamostragens do intervalo de confiança
SEED = 42  # semente fixa: o intervalo é reprodutível

# (coluna, rótulo, melhor quando)
LOAD_METRICS = [
    ("lat_p50_ms", "Latência p50 (ms)", "menor"),
    ("lat_p95_ms", "Latência p95 (ms)", "menor"),
    ("lat_p99_ms", "Latência p99 (ms)", "menor"),
    ("throughput_rps", "Vazão (req/s)", "maior"),
    ("error_rate", "Taxa de erro", "menor"),
    ("consistency_p95_ms", "Tempo até consistência p95 (ms)", "menor"),
    ("cpu_app_cores", "CPU camada de app (núcleos)", "menor"),
    ("cpu_total_cores", "CPU total (núcleos)", "menor"),
    ("mem_app_mean_mb", "Memória camada de app (MB)", "menor"),
    ("mem_total_mean_mb", "Memória total (MB)", "menor"),
]
GLOBAL_METRICS = [
    ("startup_s", "Inicialização da camada de app (s)", "menor"),
    ("boot_ms_max", "Boot da aplicação mais lenta (ms)", "menor"),
    ("mem_app_idle_mb", "Memória ociosa da camada de app (MB)", "menor"),
]


def a12(x: np.ndarray, y: np.ndarray) -> float:
    """Probabilidade de um valor de y superar um de x (empates contam meio)."""
    greater = (y[:, None] > x[None, :]).sum()
    ties = (y[:, None] == x[None, :]).sum()
    return (greater + 0.5 * ties) / (len(x) * len(y))


def magnitude(a: float) -> str:
    d = abs(a - 0.5)
    return "desprezível" if d < 0.06 else "pequeno" if d < 0.14 else "médio" if d < 0.21 else "grande"


def holm(pvalues: pd.Series) -> pd.Series:
    p = pvalues.to_numpy(dtype=float)
    order = np.argsort(p)
    m = len(p)
    adjusted = np.empty(m)
    running = 0.0
    for rank, idx in enumerate(order):
        running = max(running, min(1.0, (m - rank) * p[idx]))
        adjusted[idx] = running
    return pd.Series(adjusted, index=pvalues.index)


def compare(x: np.ndarray, y: np.ndarray) -> dict:
    out = {"n_mono": len(x), "n_micro": len(y)}
    if len(x) < 2 or len(y) < 2:
        return out | {"test": "n insuficiente", "p": np.nan, "a12": np.nan}
    normal = all(len(v) >= 3 and np.ptp(v) > 0 and stats.shapiro(v).pvalue > ALPHA for v in (x, y))
    if normal:
        p = stats.ttest_ind(x, y, equal_var=False).pvalue
        test = "Welch t"
    elif np.ptp(np.concatenate([x, y])) == 0:
        p, test = 1.0, "constante"
    else:
        p = stats.mannwhitneyu(x, y, alternative="two-sided").pvalue
        test = "Mann-Whitney U"
    return out | {"test": test, "p": float(p), "a12": a12(x, y)}


def median_diff_ci(x: np.ndarray, y: np.ndarray) -> dict:
    """IC 95% bootstrap (percentil) da diferença relativa das medianas, (micro − mono) / mono, em %."""
    nan = {"ci95_lo_pct": np.nan, "ci95_hi_pct": np.nan}
    if len(x) < 2 or len(y) < 2:
        return nan
    rng = np.random.default_rng(SEED)
    mx = np.median(rng.choice(x, (BOOTSTRAP, len(x))), axis=1)
    my = np.median(rng.choice(y, (BOOTSTRAP, len(y))), axis=1)
    with np.errstate(divide="ignore", invalid="ignore"):
        d = (my - mx) / mx * 100
    d = d[np.isfinite(d)]
    if len(d) < 0.95 * BOOTSTRAP:  # mediana do monólito zero (ex.: taxa de erro): diferença relativa indefinida
        return nan
    lo, hi = np.percentile(d, [2.5, 97.5])
    return {"ci95_lo_pct": float(lo), "ci95_hi_pct": float(hi)}


def describe(v: np.ndarray) -> dict:
    q1, med, q3 = np.percentile(v, [25, 50, 75]) if len(v) else (np.nan,) * 3
    return {"median": med, "q1": q1, "q3": q3, "mean": v.mean() if len(v) else np.nan, "sd": v.std(ddof=1) if len(v) > 1 else np.nan}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--runs", type=Path, default=ROOT / "analysis" / "out" / "runs.csv")
    parser.add_argument("--out", type=Path, default=ROOT / "analysis" / "out")
    args = parser.parse_args()
    runs = pd.read_csv(args.runs)

    tests, descriptive = [], []

    def add(group: str, scenario: str, rate, sub: pd.DataFrame, col: str, label: str, better: str) -> None:
        if col not in sub:
            return
        x = sub.loc[sub["arch"] == A, col].dropna().to_numpy(dtype=float)
        y = sub.loc[sub["arch"] == B, col].dropna().to_numpy(dtype=float)
        if len(x) == 0 and len(y) == 0:
            return
        dx, dy = describe(x), describe(y)
        for arch, d in ((A, dx), (B, dy)):
            descriptive.append({"group": group, "scenario": scenario, "rate": rate, "metric": col, "arch": arch} | d)
        tests.append(
            {"group": group, "scenario": scenario, "rate": rate, "metric": col, "label": label, "better": better,
             "median_mono": dx["median"], "median_micro": dy["median"],
             "diff_pct": (dy["median"] - dx["median"]) / dx["median"] * 100 if dx["median"] else np.nan}
            | median_diff_ci(x, y)
            | compare(x, y)
        )

    for (scenario, rate), sub in runs.groupby(["scenario", "rate"]):
        for col, label, better in LOAD_METRICS:
            if col.startswith("consistency") and scenario == "browse":
                continue
            add("carga", scenario, rate, sub, col, label, better)
    for col, label, better in GLOBAL_METRICS:
        add("global", "todos", "-", runs, col, label, better)

    t = pd.DataFrame(tests)
    tested = t["p"].notna()  # comparações sem dados suficientes ficam fora da família de Holm
    t["p_holm"] = np.nan
    t.loc[tested, "p_holm"] = holm(t.loc[tested, "p"])
    t["significant"] = t["p_holm"] < ALPHA
    t["effect"] = t["a12"].map(lambda v: magnitude(v) if pd.notna(v) else "")

    def verdict(r) -> str:
        if pd.isna(r["p_holm"]):
            return "não testado (n < 2 em algum grupo)"
        if not r["significant"]:
            return "sem diferença significativa"
        micro_higher = r["a12"] > 0.5
        micro_better = micro_higher == (r["better"] == "maior")
        return f"{'microsserviços' if micro_better else 'monólito'} melhor ({r['effect']})"

    t["verdict"] = t.apply(verdict, axis=1)

    args.out.mkdir(parents=True, exist_ok=True)
    t.to_csv(args.out / "tests.csv", index=False)
    pd.DataFrame(descriptive).to_csv(args.out / "descriptive.csv", index=False)

    lines = [
        "# Resultados dos testes de hipótese",
        "",
        f"Execuções: {len(runs)} · testes: {int(tested.sum())} de {len(t)} comparações · α = {ALPHA} com correção de Holm · "
        "A12 = P(microsserviços > monólito) · IC 95% Δ %: bootstrap percentil da diferença relativa das medianas "
        f"({BOOTSTRAP} reamostragens).",
        "",
    ]
    for (group, scenario), sub in t.groupby(["group", "scenario"], sort=False):
        lines += [f"## {'Cenário ' + scenario if group == 'carga' else 'Métricas independentes de carga'}", ""]
        lines += ["| Taxa | Métrica | Mediana mono | Mediana micro | Δ % | IC 95% Δ % | Teste | p (Holm) | A12 | Conclusão |",
                  "|---:|---|---:|---:|---:|---:|---|---:|---:|---|"]
        for _, r in sub.iterrows():
            ci = (f"[{r['ci95_lo_pct']:+.1f}; {r['ci95_hi_pct']:+.1f}]"
                  if pd.notna(r["ci95_lo_pct"]) else "–")
            lines.append(
                f"| {r['rate']} | {r['label']} | {r['median_mono']:.4g} | {r['median_micro']:.4g} | "
                f"{r['diff_pct']:+.1f} | {ci} | {r['test']} | {r['p_holm']:.3g} | {r['a12']:.2f} | {r['verdict']} |"
            )
        lines.append("")
    (args.out / "tests.md").write_text("\n".join(lines))
    print(f"{len(t)} testes -> {args.out / 'tests.csv'}, {args.out / 'tests.md'}")


if __name__ == "__main__":
    main()
