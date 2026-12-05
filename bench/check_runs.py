#!/usr/bin/env python3
"""Confere a saúde das execuções de um diretório de resultados (piloto ou experimento).

    python3 bench/check_runs.py [results/raw]

Verificações (checagens de manipulação, para relatar no artigo):
  - ambiente: governor da CPU registrado em environment.json;
  - completude: toda célula (arquitetura × cenário × taxa) tem as repetições previstas com status ok;
  - carga aplicada: taxa de erro e iterações descartadas na janela de medição (acima de 1% = saturação:
    a carga oferecida não foi atendida);
  - consistência: pedidos que continuaram PENDING depois da espera.
Sai com código 1 se algum item precisar de atenção; o relatório diz qual e onde.
"""

from __future__ import annotations

import json
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LIMIT = 0.01  # 1%: mesmo critério de saturação da calibração


def main() -> None:
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "results" / "raw"
    env_file = out / "environment.json"
    if not env_file.exists():
        sys.exit(f"{env_file} não existe: o diretório não tem execuções do runner")
    env = json.loads(env_file.read_text())
    cfg = env.get("config", {})
    problems: list[str] = []

    gov = env.get("cpu_governor", {}).get("governor", "?")
    if gov != "performance":
        problems.append(f"governor registrado = {gov} (esperado: performance)")

    cells: dict[tuple, list[dict]] = defaultdict(list)
    errors = 0
    for run_json in sorted(out.glob("*/*/r*/rep*/run.json")):
        meta = json.loads(run_json.read_text())
        key = (meta["arch"], meta["scenario"], meta["rate"])
        if meta.get("status") != "ok":
            errors += 1
            problems.append(f"execução com erro: {run_json.parent.relative_to(out)} -> {meta.get('error', '?').splitlines()[0]}")
            continue
        m = json.loads((run_json.parent / "summary.json").read_text())["metrics"]
        v = lambda k: m.get(k, {}).get("values", {})  # noqa: E731
        offered = meta["rate"] * meta["duration_s"]
        cells[key].append({
            "error": v("http_req_failed{scenario:measure}").get("rate", 0.0),
            "dropped": v("dropped_iterations{scenario:measure}").get("count", 0) / offered,
            "pending": (meta.get("consistency") or {}).get("pending", 0),
        })

    reps = cfg.get("repetitions", 1)
    expected = [(a, s, r) for a in cfg.get("architectures", []) for s, rates in cfg.get("rates", {}).items() for r in rates]
    print(f"{'arquitetura':<14}{'cenário':<10}{'taxa':>6}{'ok':>6}{'erro máx':>10}{'descart. máx':>14}{'pendentes':>11}")
    for key in sorted(set(expected) | set(cells)):
        runs = cells.get(key, [])
        err = max((r["error"] for r in runs), default=0.0)
        drop = max((r["dropped"] for r in runs), default=0.0)
        pend = sum(r["pending"] for r in runs)
        flag = ""
        if len(runs) < reps:
            flag += "  INCOMPLETA"
            problems.append(f"célula {key}: {len(runs)} de {reps} execuções ok (rode o mesmo comando de novo para completar)")
        if err > LIMIT or drop > LIMIT:
            flag += "  SATURAÇÃO"
            problems.append(f"célula {key}: erro máx {err:.2%}, descartadas máx {drop:.2%} (carga oferecida não atendida)")
        if pend:
            flag += "  PENDENTES"
            problems.append(f"célula {key}: {pend} pedidos ainda PENDING após a espera")
        print(f"{key[0]:<14}{key[1]:<10}{key[2]:>6}{len(runs):>3}/{reps:<2}{err:>10.2%}{drop:>14.2%}{pend:>11}{flag}")

    total_ok = sum(len(v) for v in cells.values())
    print(f"\ngovernor: {gov} · execuções ok: {total_ok} de {len(expected) * reps} previstas · com erro (pendentes de refazer): {errors}")
    if problems:
        print("\nATENÇÃO:")
        for p in problems:
            print(f"  - {p}")
        sys.exit(1)
    print("Tudo certo.")


if __name__ == "__main__":
    main()
