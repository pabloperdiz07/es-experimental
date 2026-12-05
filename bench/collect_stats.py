"""Coleta CPU e memória dos containers de um projeto Compose via API do Docker (socket unix), a ~1 Hz.

Grava uma linha por container por amostra:
    ts, service, container, cpu_ns, mem_bytes, mem_ws_bytes
- cpu_ns é o contador acumulado de CPU do cgroup. A média de núcleos numa janela é Δcpu_ns / Δt / 1e9,
  o que é mais preciso que o percentual instantâneo do `docker stats`.
- mem_ws_bytes é o working set (uso − inactive_file), o mesmo critério do `docker stats`.

Uso isolado (o runner usa a classe StatsCollector diretamente):
    python bench/collect_stats.py shop-micro saida.csv
"""

from __future__ import annotations

import csv
import http.client
import json
import socket
import sys
import threading
import time
import urllib.parse
from pathlib import Path

DOCKER_SOCKET = "/var/run/docker.sock"
FIELDS = ["ts", "service", "container", "cpu_ns", "mem_bytes", "mem_ws_bytes"]


class _UnixHTTPConnection(http.client.HTTPConnection):
    def __init__(self, socket_path: str, timeout: float = 5.0) -> None:
        super().__init__("localhost", timeout=timeout)
        self._socket_path = socket_path

    def connect(self) -> None:
        sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        sock.settimeout(self.timeout)
        sock.connect(self._socket_path)
        self.sock = sock


class DockerApi:
    def __init__(self, socket_path: str = DOCKER_SOCKET) -> None:
        self._conn = _UnixHTTPConnection(socket_path)

    def get(self, path: str):
        try:
            self._conn.request("GET", path)
            res = self._conn.getresponse()
        except (ConnectionError, http.client.HTTPException, OSError):
            self._conn.close()  # reconecta na próxima chamada
            self._conn.request("GET", path)
            res = self._conn.getresponse()
        body = res.read()
        if res.status != 200:
            raise RuntimeError(f"Docker API {path} -> {res.status}: {body[:200]!r}")
        return json.loads(body)

    def project_containers(self, project: str) -> dict[str, str]:
        """{container_id: nome_do_serviço} dos containers em execução do projeto."""
        filters = urllib.parse.quote(json.dumps({"label": [f"com.docker.compose.project={project}"]}))
        return {
            c["Id"]: c["Labels"].get("com.docker.compose.service", c["Names"][0])
            for c in self.get(f"/containers/json?filters={filters}")
        }

    def stats(self, container_id: str) -> dict:
        return self.get(f"/containers/{container_id}/stats?stream=false&one-shot=true")


def _sample(api: DockerApi, cid: str, service: str) -> dict | None:
    try:
        s = api.stats(cid)
    except RuntimeError:
        return None  # container saiu no meio da coleta
    mem = s.get("memory_stats") or {}
    usage = int(mem.get("usage") or 0)
    inactive = int((mem.get("stats") or {}).get("inactive_file") or 0)
    return {
        "ts": f"{time.time():.3f}",
        "service": service,
        "container": cid[:12],
        "cpu_ns": int(((s.get("cpu_stats") or {}).get("cpu_usage") or {}).get("total_usage") or 0),
        "mem_bytes": usage,
        "mem_ws_bytes": max(usage - inactive, 0),
    }


class StatsCollector(threading.Thread):
    """Thread que amostra todos os containers do projeto até stop() ser chamado."""

    def __init__(self, project: str, out_csv: Path, interval_s: float = 1.0) -> None:
        super().__init__(daemon=True, name=f"stats-{project}")
        self.project = project
        self.out_csv = out_csv
        self.interval_s = interval_s
        self._stop_event = threading.Event()
        self.error: Exception | None = None

    def stop(self) -> None:
        self._stop_event.set()
        self.join(timeout=10)

    def run(self) -> None:
        try:
            api = DockerApi()
            with self.out_csv.open("w", newline="") as fh:
                writer = csv.DictWriter(fh, fieldnames=FIELDS)
                writer.writeheader()
                containers = api.project_containers(self.project)
                next_tick = time.monotonic()
                while not self._stop_event.is_set():
                    for cid, service in containers.items():
                        row = _sample(api, cid, service)
                        if row:
                            writer.writerow(row)
                    fh.flush()
                    next_tick += self.interval_s
                    self._stop_event.wait(max(0.0, next_tick - time.monotonic()))
        except Exception as exc:  # registrado e reportado pelo runner
            self.error = exc


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    collector = StatsCollector(sys.argv[1], Path(sys.argv[2]))
    collector.start()
    print("coletando; Ctrl+C para parar", file=sys.stderr)
    try:
        while collector.is_alive():
            time.sleep(0.5)
    except KeyboardInterrupt:
        collector.stop()
