#!/usr/bin/env bash
# Métricas estáticas de manutenibilidade das duas arquiteturas -> metrics/static/out/
set -euo pipefail
cd "$(dirname "$0")/../.."

if [[ ! -x metrics/static/.bin/scc ]]; then
  echo "instalando scc v3.7.0 em metrics/static/.bin ..."
  GOBIN="$PWD/metrics/static/.bin" go install github.com/boyter/scc/v3@v3.7.0
fi

python3 metrics/static/static_metrics.py
