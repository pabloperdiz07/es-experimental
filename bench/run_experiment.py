#!/usr/bin/env python3
"""Orquestra o experimento monólito modular × microsserviços.

Subcomandos:
  build       constrói as imagens das duas arquiteturas
  calibrate   procura a saturação: uma arquitetura, um cenário, taxas crescentes, execuções curtas
  pilot       1 repetição curta de cada célula (valida o harness de ponta a ponta)
  run         experimento completo definido em bench/experiment.toml (ordem aleatória, retomável)

Cada execução é independente: a pilha é recriada do zero (banco em tmpfs, novo seed), sobe primeiro a
infraestrutura, mede o tempo até a camada de aplicação ficar saudável, amostra a memória ociosa, roda o k6
(aquecimento + medição), espera os pedidos assíncronos concluírem e derruba tudo.

Resultados: <out>/<arquitetura>/<cenário>/r<taxa>/rep<NN>/{run.json, summary.json, stats.csv, k6.log}
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import random
import re
import subprocess
import sys
import time
import tomllib
from dataclasses import dataclass
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from collect_stats import StatsCollector  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
SCENARIOS = ("browse", "checkout", "mixed")


@dataclass(frozen=True)
class Arch:
    name: str
    project: str
    compose_file: str
    infra: tuple[str, ...]
    apps: tuple[str, ...]
    orders_db: str


ARCHS = {
    "monolith": Arch(
        "monolith", "shop-monolith", "infra/compose.monolith.yml", ("postgres",), ("monolith",), "shop"
    ),
    "microservices": Arch(
        "microservices",
        "shop-micro",
        "infra/compose.microservices.yml",
        ("postgres", "rabbitmq"),
        ("catalog-service", "inventory-service", "orders-service", "payments-service", "notifications-service"),
        "orders",
    ),
}


# --------------------------------------------------------------------------------------------- utilidades


def log(msg: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


def parse_duration(text: str) -> int:
    match = re.fullmatch(r"(\d+)\s*([smh])", text.strip())
    if not match:
        raise ValueError(f"duração inválida: {text!r} (use ex.: 30s, 3m, 1h)")
    return int(match[1]) * {"s": 1, "m": 60, "h": 3600}[match[2]]


def parse_cpuset(text: str) -> set[int]:
    cpus: set[int] = set()
    for part in text.split(","):
        lo, _, hi = part.partition("-")
        cpus.update(range(int(lo), int(hi or lo) + 1))
    return cpus


def fmt_secs(s: float) -> str:
    s = int(s)
    return f"{s // 3600}h{s % 3600 // 60:02d}m" if s >= 3600 else f"{s // 60}m{s % 60:02d}s"


def compose(arch: Arch, *args: str, capture: bool = False, check: bool = True) -> subprocess.CompletedProcess:
    cmd = ["docker", "compose", "-p", arch.project, "-f", "infra/compose.base.yml", "-f", arch.compose_file, *args]
    return subprocess.run(cmd, cwd=ROOT, check=check, text=True, capture_output=capture)


def psql(arch: Arch, sql: str) -> list[str]:
    res = compose(
        arch, "exec", "-T", "postgres", "psql", "-U", "postgres", "-d", arch.orders_db, "-At", "-F", ",", "-c", sql,
        capture=True,
    )
    return [line for line in res.stdout.splitlines() if line]


def image_id(app: str) -> str:
    res = subprocess.run(
        ["docker", "image", "inspect", "--format", "{{.Id}}", f"shop/{app}:latest"], text=True, capture_output=True
    )
    return res.stdout.strip()


def down_all() -> None:
    for arch in ARCHS.values():
        compose(arch, "down", "-v", "--remove-orphans", "--timeout", "10", capture=True, check=False)


def cpu_governor() -> dict[str, str]:
    """Governor e preferência de energia da CPU (frequência dinâmica muda latência e CPU por requisição)."""
    base = Path("/sys/devices/system/cpu/cpu0/cpufreq")
    read = lambda name: (base / name).read_text().strip() if (base / name).exists() else ""  # noqa: E731
    no_turbo = Path("/sys/devices/system/cpu/intel_pstate/no_turbo")
    return {"driver": read("scaling_driver"), "governor": read("scaling_governor"),
            "energy_performance_preference": read("energy_performance_preference"),
            "no_turbo": no_turbo.read_text().strip() if no_turbo.exists() else ""}


def warn_environment() -> None:
    gov = cpu_governor()
    if gov["governor"] and gov["governor"] != "performance":
        log(f"aviso: governor da CPU = {gov['governor']} (EPP {gov['energy_performance_preference'] or '-'}). "
            "A frequência vai variar com a carga; para menos ruído use 'performance' (ver README).")
    others = subprocess.run(["docker", "ps", "--format", "{{.Names}}"], text=True, capture_output=True).stdout.split()
    others = [n for n in others if not n.startswith(("shop-monolith", "shop-micro"))]
    if others:
        log(f"aviso: outros containers em execução competem por recursos: {', '.join(others)}")


def write_environment(out: Path, cfg: dict) -> None:
    """Registra o ambiente de execução (reprodutibilidade)."""
    def sh(*cmd: str) -> str:
        # LC_ALL=C: com o sistema em pt-BR, o lscpu escreve "Nome do modelo" e o campo ficava vazio.
        return subprocess.run(cmd, text=True, capture_output=True, env={**os.environ, "LC_ALL": "C"}).stdout.strip()

    lscpu = sh("lscpu")
    model = next((ln.split(":", 1)[1].strip() for ln in lscpu.splitlines() if ln.startswith("Model name")), "")
    env = {
        "kernel": platform.release(),
        "cpu_model": model,
        "cpu_count": os.cpu_count(),
        "mem_total_kb": next(
            (int(ln.split()[1]) for ln in Path("/proc/meminfo").read_text().splitlines() if ln.startswith("MemTotal")), 0
        ),
        "docker": sh("docker", "version", "--format", "{{.Server.Version}}"),
        "compose": sh("docker", "compose", "version", "--short"),
        "cpu_governor": cpu_governor(),
        "images": {app: image_id(app) for arch in ARCHS.values() for app in arch.apps},
        "config": cfg,
    }
    out.mkdir(parents=True, exist_ok=True)
    (out / "environment.json").write_text(json.dumps(env, indent=2, ensure_ascii=False))


# ------------------------------------------------------------------------------------------ uma execução


def execute_run(arch: Arch, scenario: str, rate: int, run_dir: Path, opts: dict) -> dict:
    warmup_s, duration_s = parse_duration(opts["warmup"]), parse_duration(opts["duration"])
    run_dir.mkdir(parents=True, exist_ok=True)
    meta: dict = {
        "arch": arch.name, "scenario": scenario, "rate": rate, "rep": opts.get("rep", 0),
        "warmup_s": warmup_s, "duration_s": duration_s, "status": "error",
        "images": {app: image_id(app) for app in arch.apps},
    }
    collector: StatsCollector | None = None
    try:
        down_all()
        meta["t_infra_start"] = time.time()
        compose(arch, "up", "-d", "--wait", *arch.infra, capture=True)

        # Tempo de inicialização da camada de aplicação: do `up` até todos os healthchecks passarem.
        meta["t_app_start"] = time.time()
        compose(arch, "up", "-d", "--wait", *arch.apps, capture=True)
        meta["t_app_ready"] = time.time()
        meta["startup_s"] = meta["t_app_ready"] - meta["t_app_start"]
        compose(arch, "up", "-d", "--wait", "gateway", capture=True)

        logs = compose(arch, "logs", "--no-log-prefix", *arch.apps, capture=True).stdout
        meta["boot"] = [json.loads(ln) for ln in logs.splitlines() if ln.startswith('{"event":"ready"')]

        collector = StatsCollector(arch.project, run_dir / "stats.csv")
        collector.start()
        meta["t_idle_start"] = time.time()
        time.sleep(opts["idle_seconds"])

        meta["t_k6_start"] = time.time()
        k6 = subprocess.run(
            [
                "docker", "run", "--rm", "--name", f"{arch.project}-k6",
                "--user", f"{os.getuid()}:{os.getgid()}",
                "--network", f"{arch.project}_default",
                "--cpuset-cpus", opts["k6_cpuset"],
                "-v", f"{ROOT / 'bench' / 'k6'}:/scripts:ro",
                "-v", f"{run_dir.resolve()}:/out",
                "-e", "BASE_URL=http://gateway:8080", "-e", f"RATE={rate}",
                "-e", f"WARMUP={warmup_s}s", "-e", f"DURATION={duration_s}s", "-e", f"SEED={opts['seed']}",
                opts["k6_image"], "run", "--quiet", "--no-usage-report", f"/scripts/{scenario}.js",
            ],
            text=True, capture_output=True,
        )
        meta["t_k6_end"] = time.time()
        (run_dir / "k6.log").write_text(k6.stdout + k6.stderr)
        meta["k6_exit_code"] = k6.returncode
        meta["k6_line"] = k6.stdout.strip().splitlines()[-1] if k6.stdout.strip() else ""
        if k6.returncode != 0 or not (run_dir / "summary.json").exists():
            raise RuntimeError(f"k6 falhou (exit {k6.returncode}); ver {run_dir / 'k6.log'}")

        # Janela de medição: os últimos `duration_s` segundos do teste, pelo relógio registrado pelo próprio k6
        # (exclui a subida/descida do container do k6).
        end = json.loads((run_dir / "timing.json").read_text())["endMs"] / 1000
        meta["window"] = [end - duration_s, end]
        if scenario != "browse":
            meta["consistency"] = settle_and_measure(arch, meta["window"], opts["settle_timeout_seconds"])
        meta["status"] = "ok"
    except Exception as exc:
        meta["error"] = f"{type(exc).__name__}: {exc}"
        if isinstance(exc, subprocess.CalledProcessError):
            meta["error"] += f"\n{exc.stderr or ''}"
        raise
    finally:
        if collector:
            collector.stop()
            if collector.error:
                meta["status"] = "error"
                meta["error"] = f"coletor: {collector.error}"
        (run_dir / "run.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False))
        down_all()
    return meta


def settle_and_measure(arch: Arch, window: list[float], timeout_s: int) -> dict:
    """Espera os pedidos da janela saírem de PENDING e mede o tempo até consistência (pagamento aplicado)."""
    where = f"created_at >= to_timestamp({window[0]:.3f}) AND created_at < to_timestamp({window[1]:.3f})"
    started = time.time()
    while True:
        pending = int(psql(arch, f"SELECT count(*) FROM orders.orders WHERE status = 'PENDING' AND {where}")[0])
        if pending == 0 or time.time() - started > timeout_s:
            break
        time.sleep(1)
    row = psql(
        arch,
        f"""WITH w AS (
              SELECT status, extract(epoch FROM coalesce(paid_at, cancelled_at) - created_at) * 1000 AS ms
                FROM orders.orders WHERE {where})
            SELECT count(*),
                   count(*) FILTER (WHERE status = 'PENDING'),
                   count(*) FILTER (WHERE status = 'PAID'),
                   count(*) FILTER (WHERE status = 'CANCELLED'),
                   percentile_cont(0.5) WITHIN GROUP (ORDER BY ms),
                   percentile_cont(0.95) WITHIN GROUP (ORDER BY ms),
                   percentile_cont(0.99) WITHIN GROUP (ORDER BY ms),
                   avg(ms), max(ms)
              FROM w""",
    )[0].split(",")
    num = lambda v: float(v) if v else None  # noqa: E731
    return {
        "settle_s": time.time() - started,
        "orders": int(row[0]), "pending": int(row[1]), "paid": int(row[2]), "cancelled": int(row[3]),
        "ms_p50": num(row[4]), "ms_p95": num(row[5]), "ms_p99": num(row[6]), "ms_avg": num(row[7]), "ms_max": num(row[8]),
    }


# ------------------------------------------------------------------------------------------- comandos


def load_config(path: Path) -> dict:
    cfg = tomllib.loads(path.read_text())
    for arch in cfg["architectures"]:
        if arch not in ARCHS:
            sys.exit(f"arquitetura desconhecida em {path}: {arch}")
    return cfg


def set_affinity(cpus: str) -> None:
    try:
        os.sched_setaffinity(0, parse_cpuset(cpus))
    except (AttributeError, OSError) as exc:
        log(f"aviso: não foi possível fixar a afinidade do runner em {cpus}: {exc}")


def run_matrix(cfg: dict, out: Path, reps: int, warmup: str, duration: str, label: str) -> None:
    cells = [
        (arch, scenario, rate, rep)
        for arch in cfg["architectures"]
        for scenario in SCENARIOS
        for rate in cfg["rates"].get(scenario, [])
        for rep in range(1, reps + 1)
    ]
    random.Random(cfg["seed"]).shuffle(cells)  # ordem aleatória: dilui deriva temporal do host entre tratamentos
    write_environment(out, cfg | {"warmup": warmup, "duration": duration, "repetitions": reps})

    def run_dir(c):
        return out / c[0] / c[1] / f"r{c[2]}" / f"rep{c[3]:02d}"

    def done(c):
        f = run_dir(c) / "run.json"
        return f.exists() and json.loads(f.read_text()).get("status") == "ok"

    warn_environment()
    todo = [c for c in cells if not done(c)]
    per_run = parse_duration(warmup) + parse_duration(duration) + cfg["idle_seconds"] + 25
    log(f"{label}: {len(cells)} execuções, {len(cells) - len(todo)} já concluídas; estimativa ≈ {fmt_secs(per_run * len(todo))}")

    started = time.time()
    failures = 0
    for i, (arch, scenario, rate, rep) in enumerate(todo, 1):
        opts = cfg | {"warmup": warmup, "duration": duration, "rep": rep}
        t0 = time.time()
        try:
            meta = execute_run(ARCHS[arch], scenario, rate, run_dir((arch, scenario, rate, rep)), opts)
            if meta["status"] != "ok":
                raise RuntimeError(meta.get("error"))
            status = f"ok  {meta['k6_line']}"
        except KeyboardInterrupt:
            log("interrompido; a pilha foi derrubada. Rode de novo para retomar.")
            raise SystemExit(130)
        except Exception as exc:
            failures += 1
            status = f"ERRO {exc}"
        elapsed = time.time() - started
        eta = elapsed / i * (len(todo) - i)
        log(f"[{i}/{len(todo)}] {arch:<13} {scenario:<8} r={rate:<5} rep={rep:02d} {fmt_secs(time.time() - t0)}  {status}  (restam ≈ {fmt_secs(eta)})")
    log(f"{label} concluído: {len(todo) - failures} ok, {failures} com erro (rode de novo para repetir as que falharam)")


def cmd_build(_: argparse.Namespace) -> None:
    for arch in ARCHS.values():
        log(f"construindo imagens: {arch.name}")
        compose(arch, "build")


def cmd_run(args: argparse.Namespace) -> None:
    cfg = load_config(args.config)
    set_affinity(cfg["runner_cpus"])
    run_matrix(cfg, args.out, args.reps or cfg["repetitions"], cfg["warmup"], cfg["duration"], "experimento")


def cmd_pilot(args: argparse.Namespace) -> None:
    cfg = load_config(args.config)
    set_affinity(cfg["runner_cpus"])
    run_matrix(cfg, args.out, args.reps, args.warmup, args.duration, "piloto")


def cmd_calibrate(args: argparse.Namespace) -> None:
    cfg = load_config(args.config)
    set_affinity(cfg["runner_cpus"])
    arch = ARCHS[args.arch]
    out = args.out / f"{arch.name}-{args.scenario}"
    print(f"{'taxa':>6} {'req/s':>8} {'p50 ms':>8} {'p95 ms':>8} {'p99 ms':>8} {'erro %':>7} {'descart.':>8}  cpu app")
    for rate in [int(r) for r in args.rates.split(",")]:
        opts = cfg | {"warmup": args.warmup, "duration": args.duration, "rep": 0}
        try:
            meta = execute_run(arch, args.scenario, rate, out / f"r{rate}", opts)
        except Exception as exc:
            print(f"{rate:>6}  ERRO: {exc}")
            break
        m = json.loads((out / f"r{rate}" / "summary.json").read_text())["metrics"]
        v = lambda k: m.get(k, {}).get("values", {})  # noqa: E731
        lat = v("http_req_duration{scenario:measure}")
        rps = v("http_reqs{scenario:measure}").get("count", 0) / meta["duration_s"]
        err = v("http_req_failed{scenario:measure}").get("rate", 0) * 100
        dropped = v("dropped_iterations{scenario:measure}").get("count", 0)
        cpu = app_cpu_cores(out / f"r{rate}" / "stats.csv", arch, meta["window"])
        print(f"{rate:>6} {rps:>8.1f} {lat.get('med', 0):>8.1f} {lat.get('p(95)', 0):>8.1f} {lat.get('p(99)', 0):>8.1f} "
              f"{err:>7.2f} {dropped:>8}  {cpu:.2f}/4", flush=True)
        if err > 1 or dropped > 0.01 * rate * meta["duration_s"]:
            print("saturou (erro > 1% ou > 1% de iterações descartadas); parando.")
            break


def app_cpu_cores(stats_csv: Path, arch: Arch, window: list[float]) -> float:
    """Núcleos médios usados pela camada de aplicação na janela (soma dos containers de app)."""
    import csv

    first: dict[str, tuple[float, int]] = {}
    last: dict[str, tuple[float, int]] = {}
    with stats_csv.open() as fh:
        for row in csv.DictReader(fh):
            ts = float(row["ts"])
            if row["service"] not in arch.apps or not (window[0] <= ts <= window[1]):
                continue
            first.setdefault(row["service"], (ts, int(row["cpu_ns"])))
            last[row["service"]] = (ts, int(row["cpu_ns"]))
    return sum((last[s][1] - first[s][1]) / 1e9 / max(last[s][0] - first[s][0], 1e-9) for s in last)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--config", type=Path, default=ROOT / "bench" / "experiment.toml")
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("build").set_defaults(func=cmd_build)

    p = sub.add_parser("run")
    p.add_argument("--out", type=Path, default=ROOT / "results" / "raw")
    p.add_argument("--reps", type=int, help="sobrescreve 'repetitions' do arquivo de configuração")
    p.set_defaults(func=cmd_run)

    p = sub.add_parser("pilot")
    p.add_argument("--out", type=Path, default=ROOT / "results" / "pilot")
    p.add_argument("--warmup", default="10s")
    p.add_argument("--duration", default="30s")
    p.add_argument("--reps", type=int, default=1)
    p.set_defaults(func=cmd_pilot)

    p = sub.add_parser("calibrate")
    p.add_argument("--arch", choices=ARCHS, required=True)
    p.add_argument("--scenario", choices=SCENARIOS, required=True)
    p.add_argument("--rates", required=True, help="taxas crescentes separadas por vírgula, ex.: 100,200,400,800")
    p.add_argument("--warmup", default="15s")
    p.add_argument("--duration", default="45s")
    p.add_argument("--out", type=Path, default=ROOT / "results" / "calibration")
    p.set_defaults(func=cmd_calibrate)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
