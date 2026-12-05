#!/usr/bin/env python3
"""Métricas estáticas de manutenibilidade por arquitetura (só biblioteca padrão).

    python3 metrics/static/static_metrics.py      (ou: npm run metrics:static)

Unidade de análise: todo o código e configuração necessários para PRODUZIR cada arquitetura.
Cada arquivo é classificado como:
  nucleo      núcleo compartilhado pelas duas (libs de domínio, contracts, shared, núcleo de messaging)
  especifico  código que só existe numa arquitetura (apps/monolith ou apps/microservices/<serviço>,
              messaging/inprocess ou messaging/rabbitmq)
  infra       Dockerfile, compose, NGINX, scripts/DDL do PostgreSQL
Testes (*.spec.ts, tests/) ficam fora.

Métricas:
  tamanho        linhas de código (scc para TS/SQL/shell/YAML; contagem simples para Dockerfile e .conf)
  complexidade   ciclomática de McCabe por função (regra complexity do ESLint)
  acoplamento    Ca, Ce e instabilidade I = Ce/(Ca+Ce) por componente (grafo de imports do dependency-cruiser)
  duplicação     jscpd sobre o TypeScript de cada arquitetura
  comunicação    dependências entre módulos que atravessam a fronteira de processo (HTTP e eventos)
  implantação    unidades implantáveis, containers, variáveis de ambiente, tamanho das imagens

Saídas em metrics/static/out/: files.csv, functions.csv, components.csv, summary.json, summary.md
"""

from __future__ import annotations

import csv
import json
import os
import re
import statistics
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "metrics" / "static" / "out"
SCC = ROOT / "metrics" / "static" / ".bin" / "scc"
NODE_BIN = ROOT / "node_modules" / ".bin"
DOMAIN = ("catalog", "inventory", "orders", "payments", "notifications")
SERVICES = tuple(f"{d}-service" for d in DOMAIN)

ARCHS = {
    "monolith": {
        "label": "Monólito modular",
        "apps_root": "apps",
        "apps": ("monolith",),
        "messaging": "inprocess",
        "compose": "infra/compose.monolith.yml",
        "nginx": "infra/nginx/monolith.conf",
        "project": "shop-monolith",
    },
    "microservices": {
        "label": "Microsserviços",
        "apps_root": "apps/microservices",
        "apps": SERVICES,
        "messaging": "rabbitmq",
        "compose": "infra/compose.microservices.yml",
        "nginx": "infra/nginx/microservices.conf",
        "project": "shop-micro",
    },
}


def rel(p: Path) -> str:
    return p.relative_to(ROOT).as_posix()


def run(cmd: list[str], **kw) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, cwd=ROOT, text=True, capture_output=True, **kw)


# ------------------------------------------------------------------------------------- conjuntos de arquivos


def ts_files(base: str) -> list[str]:
    return sorted(rel(p) for p in (ROOT / base).rglob("*.ts") if not p.name.endswith(".spec.ts"))


def app_files(arch: str) -> list[str]:
    """TypeScript das aplicações (composição) de uma arquitetura."""
    a = ARCHS[arch]
    return [f for app in a["apps"] for f in ts_files(f"{a['apps_root']}/{app}")]


def file_sets() -> dict[str, dict[str, list[str]]]:
    """{arquitetura: {categoria: [arquivos]}}"""
    core = [f for f in ts_files("libs") if not re.match(r"libs/messaging/src/(inprocess|rabbitmq)/", f)]
    infra_common = ["infra/Dockerfile", "infra/compose.base.yml"] + sorted(
        rel(p) for p in (ROOT / "infra" / "postgres").rglob("*") if p.is_file()
    )
    sets = {}
    for name, a in ARCHS.items():
        specific = app_files(name) + ts_files(
            f"libs/messaging/src/{a['messaging']}"
        )
        sets[name] = {"nucleo": core, "especifico": specific, "infra": infra_common + [a["compose"], a["nginx"]]}
    return sets


# ---------------------------------------------------------------------------------------------- tamanho


def simple_loc(path: str) -> int:
    lines = (ROOT / path).read_text().splitlines()
    return sum(1 for ln in lines if ln.strip() and not ln.strip().startswith(("#", "//", "--")))


def loc_by_file(files: list[str]) -> dict[str, int]:
    res = run([str(SCC), "--by-file", "--format", "json", *files])
    if res.returncode != 0:
        sys.exit(f"scc falhou: {res.stderr}\nInstale com: GOBIN=$PWD/metrics/static/.bin go install github.com/boyter/scc/v3@v3.7.0")
    loc = {f["Location"]: f["Code"] for lang in json.loads(res.stdout) for f in lang["Files"]}
    for f in files:  # arquivos que o scc não reconhece isoladamente (Dockerfile, *.conf)
        loc.setdefault(f, simple_loc(f))
    return loc


# -------------------------------------------------------------------------------------------- complexidade


def complexity_by_function(files: list[str]) -> list[dict]:
    res = run([str(NODE_BIN / "eslint"), "-c", "metrics/static/eslint.complexity.mjs", "-f", "json", *files])
    if not res.stdout.strip().startswith("["):
        sys.exit(f"eslint falhou: {res.stderr or res.stdout}")
    out = []
    for f in json.loads(res.stdout):
        for m in f["messages"]:
            match = re.search(r"^(.*) has a complexity of (\d+)", m["message"])
            if match:
                out.append({"file": rel(Path(f["filePath"])), "line": m["line"], "function": match[1], "cc": int(match[2])})
    return out


# -------------------------------------------------------------------------------------------- acoplamento


def component_of(path: str) -> str | None:
    """Componente = uma aplicação (apps/monolith, apps/microservices/<serviço>) ou uma lib (libs/<lib>)."""
    m = re.match(r"(apps/microservices/[^/]+|apps/[^/]+|libs/[^/]+)/", path)
    return m[1] if m else None


def import_graph() -> list[tuple[str, str]]:
    res = run([str(NODE_BIN / "depcruise"), "apps", "libs", "--config", ".dependency-cruiser.cjs", "--output-type", "json"])
    if not res.stdout.strip().startswith("{"):
        sys.exit(f"dependency-cruiser falhou: {res.stderr}")
    return [
        (m["source"], d["resolved"])
        for m in json.loads(res.stdout)["modules"]
        for d in m["dependencies"]
        if d["resolved"].startswith(("apps/", "libs/"))
    ]


def coupling(edges: list[tuple[str, str]], files: set[str]) -> list[dict]:
    comps: dict[str, dict[str, set[str]]] = {}
    for src, dst in edges:
        if src not in files or dst not in files:
            continue
        a, b = component_of(src), component_of(dst)
        for c in (a, b):
            comps.setdefault(c, {"out": set(), "in": set()})
        if a != b:
            comps[a]["out"].add(b)
            comps[b]["in"].add(a)
    rows = []
    for c, d in sorted(comps.items()):
        ce, ca = len(d["out"]), len(d["in"])
        rows.append({"component": c, "Ce": ce, "Ca": ca, "I": round(ce / (ca + ce), 3) if ca + ce else 0.0})
    return rows


# ------------------------------------------------------------------------------------------------ duplicação


def duplication(files: list[str], workdir: Path) -> dict:
    res = run([str(NODE_BIN / "jscpd"), "--silent", "--reporters", "json", "--output", str(workdir), "--min-tokens", "30", *files])
    report = workdir / "jscpd-report.json"
    if not report.exists():
        sys.exit(f"jscpd falhou: {res.stderr}")
    total = json.loads(report.read_text())["statistics"]["total"]
    return {"clones": total["clones"], "dup_lines": total["duplicatedLines"], "dup_pct": round(total["percentage"], 2)}


# ------------------------------------------------------------------------------------------- comunicação


def event_bindings() -> dict[str, dict[str, set[str]]]:
    """{módulo: {"publica": eventos, "consome": eventos}} a partir do código dos módulos de domínio."""
    out = {}
    for d in DOMAIN:
        text = "\n".join((ROOT / f).read_text() for f in ts_files(f"libs/{d}"))
        out[d] = {
            "publica": set(re.findall(r"publish\(\s*Events\.(\w+)", text)),
            "consome": set(re.findall(r"@HandlesEvent\(\s*Events\.(\w+)\s*\)", text)),
        }
    return out


def sync_ports(arch: str) -> list[str]:
    """Portas síncronas implementadas por chamada remota (classes *HttpAdapter) na arquitetura."""
    text = "\n".join((ROOT / f).read_text() for f in app_files(arch))
    return re.findall(r"class (\w+)HttpAdapter implements (\w+)Port", text)


def communication(arch: str) -> dict:
    bindings = event_bindings()
    flows = [
        (producer, consumer, ev)
        for producer, b in bindings.items()
        for ev in b["publica"]
        for consumer, c in bindings.items()
        if ev in c["consome"] and consumer != producer
    ]
    remote_sync = sync_ports(arch)
    distributed = arch == "microservices"
    return {
        "fluxos_de_evento": len(flows),
        "filas_ou_assinaturas": sum(len(b["consome"]) for b in bindings.values()),
        "dependencias_sincronas_remotas": len(remote_sync),
        "dependencias_entre_processos": (len(flows) + len(remote_sync)) if distributed else 0,
    }


# ------------------------------------------------------------------------------------------- implantação


def deployment(arch: str) -> dict:
    a = ARCHS[arch]
    res = run(["docker", "compose", "-p", a["project"], "-f", "infra/compose.base.yml", "-f", a["compose"],
               "config", "--format", "json"])
    if res.returncode != 0:
        sys.exit(f"docker compose config falhou: {res.stderr}")
    services = json.loads(res.stdout)["services"]
    app_services = [s for s in services if s in a["apps"]]
    sizes = {}
    for app in a["apps"]:
        r = run(["docker", "image", "inspect", "--format", "{{.Size}}", f"shop/{app}:latest"])
        if r.returncode == 0:
            sizes[app] = int(r.stdout.strip())
    return {
        "unidades_implantaveis": len(app_services),
        "containers": len(services),
        "variaveis_de_ambiente_app": sum(len(services[s].get("environment") or {}) for s in app_services),
        "imagens_mb_soma": round(sum(sizes.values()) / 1e6, 1) if sizes else None,
        "imagem_mb_cada": round(statistics.mean(sizes.values()) / 1e6, 1) if sizes else None,
    }


# -------------------------------------------------------------------------------------------------- main


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    sets = file_sets()
    all_files = sorted({f for s in sets.values() for files in s.values() for f in files})
    loc = loc_by_file(all_files)
    functions = complexity_by_function([f for f in all_files if f.endswith(".ts")])
    edges = import_graph()

    file_rows, component_rows, summary = [], [], {}
    for arch, cats in sets.items():
        arch_files = {f for files in cats.values() for f in files}
        for cat, files in cats.items():
            for f in files:
                file_rows.append({"arch": arch, "category": cat, "file": f, "loc": loc.get(f, 0)})

        arch_funcs = [fn for fn in functions if fn["file"] in arch_files]
        cc = [fn["cc"] for fn in arch_funcs]
        specific_cc = [fn["cc"] for fn in arch_funcs if fn["file"] in set(cats["especifico"])]
        comps = coupling(edges, arch_files)
        for c in comps:
            component_rows.append({"arch": arch} | c)
        ts = sorted(f for f in arch_files if f.endswith(".ts"))
        summary[arch] = {
            "loc": {cat: sum(loc.get(f, 0) for f in files) for cat, files in cats.items()},
            "arquivos": {cat: len(files) for cat, files in cats.items()},
            "funcoes": len(cc),
            "cc_media": round(statistics.mean(cc), 2),
            "cc_max": max(cc),
            "cc_total": sum(cc),
            "cc_total_especifico": sum(specific_cc),
            "componentes": len(comps),
            "dependencias_entre_componentes": sum(c["Ce"] for c in comps),
            "instabilidade_media": round(statistics.mean(c["I"] for c in comps), 3),
            "duplicacao": duplication(ts, OUT / f"jscpd-{arch}"),
            "comunicacao": communication(arch),
            "implantacao": deployment(arch),
        }
        summary[arch]["loc"]["total"] = sum(summary[arch]["loc"].values())

    with (OUT / "files.csv").open("w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=["arch", "category", "file", "loc"])
        w.writeheader()
        w.writerows(file_rows)
    with (OUT / "functions.csv").open("w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=["file", "line", "function", "cc"])
        w.writeheader()
        w.writerows(functions)
    with (OUT / "components.csv").open("w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=["arch", "component", "Ce", "Ca", "I"])
        w.writeheader()
        w.writerows(component_rows)
    (OUT / "summary.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False))
    (OUT / "summary.md").write_text(render_markdown(summary))
    print((OUT / "summary.md").read_text())


def render_markdown(s: dict) -> str:
    m, u = s["monolith"], s["microservices"]

    def row(label: str, a, b) -> str:
        return f"| {label} | {a} | {b} |"

    lines = [
        "# Métricas estáticas por arquitetura",
        "",
        "Unidade de análise: todo o código e configuração necessários para produzir cada arquitetura (sem testes).",
        "",
        f"| Métrica | {ARCHS['monolith']['label']} | {ARCHS['microservices']['label']} |",
        "|---|---:|---:|",
        row("LOC núcleo compartilhado", m["loc"]["nucleo"], u["loc"]["nucleo"]),
        row("LOC específico da arquitetura", m["loc"]["especifico"], u["loc"]["especifico"]),
        row("LOC de infraestrutura/configuração", m["loc"]["infra"], u["loc"]["infra"]),
        row("**LOC total**", m["loc"]["total"], u["loc"]["total"]),
        row("Arquivos específicos da arquitetura", m["arquivos"]["especifico"], u["arquivos"]["especifico"]),
        row("Funções", m["funcoes"], u["funcoes"]),
        row("Complexidade ciclomática média / máx.", f"{m['cc_media']} / {m['cc_max']}", f"{u['cc_media']} / {u['cc_max']}"),
        row("Complexidade ciclomática total", m["cc_total"], u["cc_total"]),
        row("Complexidade do código específico", m["cc_total_especifico"], u["cc_total_especifico"]),
        row("Componentes (apps/ e libs/)", m["componentes"], u["componentes"]),
        row("Dependências entre componentes (imports)", m["dependencias_entre_componentes"], u["dependencias_entre_componentes"]),
        row("Instabilidade média (Ce/(Ca+Ce))", m["instabilidade_media"], u["instabilidade_media"]),
        row("Duplicação (% linhas, jscpd)", m["duplicacao"]["dup_pct"], u["duplicacao"]["dup_pct"]),
        row("Clones detectados", m["duplicacao"]["clones"], u["duplicacao"]["clones"]),
        row("Dependências entre módulos que cruzam processos", m["comunicacao"]["dependencias_entre_processos"],
            u["comunicacao"]["dependencias_entre_processos"]),
        row("  · síncronas remotas (HTTP)", m["comunicacao"]["dependencias_sincronas_remotas"],
            u["comunicacao"]["dependencias_sincronas_remotas"]),
        row("  · fluxos de evento (produtor → consumidor)", m["comunicacao"]["fluxos_de_evento"], u["comunicacao"]["fluxos_de_evento"]),
        row("Unidades implantáveis (apps)", m["implantacao"]["unidades_implantaveis"], u["implantacao"]["unidades_implantaveis"]),
        row("Containers na pilha", m["implantacao"]["containers"], u["implantacao"]["containers"]),
        row("Variáveis de ambiente das apps", m["implantacao"]["variaveis_de_ambiente_app"], u["implantacao"]["variaveis_de_ambiente_app"]),
        row("Imagens das apps (MB, soma)", m["implantacao"]["imagens_mb_soma"], u["implantacao"]["imagens_mb_soma"]),
        "",
        "Observação: o núcleo é o mesmo código nas duas colunas (decisão de desenho para isolar a arquitetura);",
        "as diferenças estão no código específico, na infraestrutura e nas fronteiras de processo.",
        "As imagens compartilham as camadas de base e de node_modules; a soma é o custo de distribuição sem deduplicação.",
        "",
    ]
    return "\n".join(lines)


if __name__ == "__main__":
    os.environ.setdefault("NO_COLOR", "1")
    main()
