"""Consolida as execuções brutas (results/raw/...) numa tabela: uma linha por execução.

    analysis/.venv/bin/python analysis/aggregate.py [--raw results/raw] [--out analysis/out]

Gera <out>/runs.csv. Métricas por execução:
  desempenho   lat_*_ms (janela de medição, todas as requisições), p95_<rota>_ms, throughput_rps,
               error_rate, dropped
  consistência consistency_p50/p95/p99_ms (pedido criado -> pagamento aplicado), orders, pending
  recursos     cpu_<grupo>_cores (média na janela), mem_<grupo>_mean_mb / _peak_mb (working set),
               mem_app_idle_mb (antes da carga), startup_s (subida da camada de app), boot_ms_max
  grupos: app (camada de aplicação), arch_infra (RabbitMQ: infraestrutura que só existe por causa
          da arquitetura), total (tudo, inclusive PostgreSQL e NGINX)
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
APP_SERVICES = {
    "monolith",
    "catalog-service",
    "inventory-service",
    "orders-service",
    "payments-service",
    "notifications-service",
}
ARCH_INFRA = {"rabbitmq"}
MB = 1024 * 1024


def slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")


def resource_metrics(stats: pd.DataFrame, window: list[float], idle: list[float]) -> dict:
    groups = {
        "app": stats["service"].isin(APP_SERVICES),
        "arch_infra": stats["service"].isin(ARCH_INFRA),
        "total": pd.Series(True, index=stats.index),
    }
    in_window = stats["ts"].between(*window)
    out: dict = {}
    for name, mask in groups.items():
        w = stats[mask & in_window]
        if w.empty:
            out.update({f"cpu_{name}_cores": 0.0, f"mem_{name}_mean_mb": 0.0, f"mem_{name}_peak_mb": 0.0})
            continue
        # CPU: contador acumulado por container -> núcleos médios na janela; soma dos containers do grupo.
        cores = 0.0
        for _, c in w.sort_values("ts").groupby("container"):
            dt = c["ts"].iloc[-1] - c["ts"].iloc[0]
            if dt > 0:
                cores += (c["cpu_ns"].iloc[-1] - c["cpu_ns"].iloc[0]) / 1e9 / dt
        # Memória: soma do grupo a cada amostra (tick de 1 s), depois média e pico.
        per_tick = w.assign(tick=w["ts"].round().astype("int64")).groupby("tick")["mem_ws_bytes"].sum() / MB
        out[f"cpu_{name}_cores"] = cores
        out[f"mem_{name}_mean_mb"] = per_tick.mean()
        out[f"mem_{name}_peak_mb"] = per_tick.max()

    idle_rows = stats[stats["service"].isin(APP_SERVICES) & stats["ts"].between(*idle)]
    if not idle_rows.empty:
        per_tick = idle_rows.assign(tick=idle_rows["ts"].round().astype("int64")).groupby("tick")["mem_ws_bytes"].sum()
        out["mem_app_idle_mb"] = per_tick.mean() / MB
    return out


def load_run(run_dir: Path) -> dict | None:
    meta = json.loads((run_dir / "run.json").read_text())
    if meta.get("status") != "ok":
        return None
    metrics = json.loads((run_dir / "summary.json").read_text())["metrics"]

    def values(key: str) -> dict:
        return metrics.get(key, {}).get("values", {})

    lat = values("http_req_duration{scenario:measure}")
    row: dict = {
        "arch": meta["arch"],
        "scenario": meta["scenario"],
        "rate": meta["rate"],
        "rep": meta["rep"],
        "lat_avg_ms": lat.get("avg"),
        "lat_p50_ms": lat.get("med"),
        "lat_p90_ms": lat.get("p(90)"),
        "lat_p95_ms": lat.get("p(95)"),
        "lat_p99_ms": lat.get("p(99)"),
        "lat_max_ms": lat.get("max"),
        "throughput_rps": values("http_reqs{scenario:measure}").get("count", 0) / meta["duration_s"],
        "error_rate": values("http_req_failed{scenario:measure}").get("rate", 0.0),
        "dropped": values("dropped_iterations{scenario:measure}").get("count", 0),
        "startup_s": meta["startup_s"],
        "boot_ms_max": max((b["uptimeMs"] for b in meta.get("boot", [])), default=None),
    }
    for key in metrics:
        m = re.fullmatch(r"http_req_duration\{scenario:measure,name:(.+)\}", key)
        if m:
            row[f"p95_{slug(m[1])}_ms"] = values(key).get("p(95)")

    consistency = meta.get("consistency") or {}
    row.update(
        {
            "orders": consistency.get("orders"),
            "pending": consistency.get("pending"),
            "consistency_p50_ms": consistency.get("ms_p50"),
            "consistency_p95_ms": consistency.get("ms_p95"),
            "consistency_p99_ms": consistency.get("ms_p99"),
        }
    )
    stats = pd.read_csv(run_dir / "stats.csv")
    row.update(resource_metrics(stats, meta["window"], [meta["t_idle_start"], meta["t_k6_start"]]))
    return row


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--raw", type=Path, default=ROOT / "results" / "raw")
    parser.add_argument("--out", type=Path, default=ROOT / "analysis" / "out")
    args = parser.parse_args()

    rows, skipped = [], 0
    for run_json in sorted(args.raw.glob("*/*/r*/rep*/run.json")):
        row = load_run(run_json.parent)
        if row is None:
            skipped += 1
        else:
            rows.append(row)
    if not rows:
        raise SystemExit(f"nenhuma execução concluída em {args.raw}")

    df = pd.DataFrame(rows).sort_values(["scenario", "rate", "arch", "rep"])
    args.out.mkdir(parents=True, exist_ok=True)
    df.to_csv(args.out / "runs.csv", index=False)
    print(f"{len(df)} execuções consolidadas em {args.out / 'runs.csv'} ({skipped} ignoradas por erro)")


if __name__ == "__main__":
    main()
