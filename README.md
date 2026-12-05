# Monólito modular × Microsserviços: experimento controlado

O mesmo domínio de e-commerce (Catálogo, Estoque, Pedidos, Pagamentos e Notificações) está implementado em duas arquiteturas:
- **monólito modular bem estruturado**;
- **microsserviços**.

As duas rodam localmente em Docker e são comparadas quanto a desempenho sob carga, uso de recursos e manutenibilidade estática. O desenho experimental completo (GQM, hipóteses, variáveis, protocolo e ameaças) está em [docs/desenho-experimental.md](docs/desenho-experimental.md).

## Como a comparação é mantida justa

- **O mesmo código de domínio nas duas.** Os módulos ficam em `libs/` e não se importam entre si; isso é verificado por `npm run lint:arch`. Só as aplicações em `apps/` mudam:

  | | Monólito (`apps/monolith`) | Microsserviços (`apps/microservices/*-service`) |
  |---|---|---|
  | Portas síncronas (Pedidos → Catálogo/Estoque) | chamada de método | HTTP/1.1 keep-alive (undici) |
  | Eventos (`order.created`, `payment.*`) | dispatcher assíncrono em processo | RabbitMQ (topic exchange, filas duráveis, publisher confirms) |
  | Dados | 1 banco, 1 schema por módulo | 1 database por serviço (mesmo servidor) |
  | Processos | 1 container, 4 workers (`node:cluster`) | 5 containers |
  | Orçamento da camada de app | 4 CPUs, 2 GB, 40 conexões ao banco | 4 CPUs, 2 GB, 40 conexões ao banco (somados) |

- **O mesmo ponto de entrada.** O NGINX fica na porta `:8080` nas duas versões, e a mesma suíte e2e passa nas duas.
- **Núcleos de CPU separados por camada** (`cpuset`), para que o gerador de carga não dispute CPU com o sistema medido.

## Estrutura

```
apps/
  monolith/      monólito modular: 1 aplicação que compõe os 5 módulos (chamadas locais, eventos em processo)
  microservices/ microsserviços: catalog-, inventory-, orders-, payments- e notifications-service
libs/            contracts (DTOs, eventos, portas) · messaging (núcleo, inprocess/, rabbitmq/) · shared
                 catalog · inventory · orders · payments · notifications   (módulos de domínio)
infra/           Dockerfile único, compose (base + uma variante por arquitetura), NGINX, DDL e seed do PostgreSQL
tests/e2e/       suíte de equivalência funcional (roda igual contra as duas arquiteturas)
bench/           k6 (browse, checkout, mixed), coletor de recursos, runner do experimento, experiment.toml
analysis/        consolidação, testes estatísticos e gráficos (Python)
metrics/static/  métricas estáticas (scc, ESLint/complexidade, dependency-cruiser, jscpd)
docs/            desenho experimental
```

## Pré-requisitos

- **Docker** com Compose v2.20 ou mais recente (usa `--wait` e `start_interval`).
- **Node.js 24** (`nvm use`, que lê o `.nvmrc`).
- **Python 3.11 ou mais recente** (o runner usa só a biblioteca padrão).
- **Go**, só para instalar o `scc` das métricas estáticas.
- **CPU:** as afinidades em `infra/compose.base.yml` e `bench/experiment.toml` assumem 24 núcleos lógicos (0–15 P-cores e 16–23 E-cores). Em outra máquina, ajuste `CPUSET_DB`, `CPUSET_APP`, `CPUSET_EDGE`, `k6_cpuset` e `runner_cpus`.

```bash
nvm use
npm ci
npm test               # testes unitários (domínio + barramento em processo)
npm run lint:arch      # fronteiras entre módulos (deve dar zero violações)
```

## Subir cada arquitetura e verificar a equivalência funcional

```bash
npm run up:monolith && npm run test:e2e && npm run down:monolith
npm run up:micro    && npm run test:e2e && npm run down:micro
```

A suíte pressupõe uma pilha recém-criada: o produto 1000 começa com estoque 10. Os comandos `down:*` apagam os dados.

## Rodar o experimento

**Para a execução do estudo, siga o [roteiro de execução](docs/roteiro-execucao.md).** Ele cobre o desenho mínimo viável em uso (2 cenários × 2 taxas × 10 repetições, 80 execuções, ≈ 3h50), a preparação e a restauração da máquina (`bench/prepare_host.sh` e `bench/restore_host.sh`), a confirmação das taxas e a conferência das execuções (`bench/check_runs.py`). Os comandos abaixo são a referência geral do runner.

```bash
python3 bench/run_experiment.py build                     # imagens das duas arquiteturas

# 1) Calibrar: taxas crescentes até saturar (uma combinação por vez)
python3 bench/run_experiment.py calibrate --arch microservices --scenario checkout --rates 100,200,400,800

# 2) Ajustar [rates] em bench/experiment.toml (~25–30% e ~75–85% da saturação do tratamento mais fraco)

# 3) Piloto curto de todas as células (valida o harness), depois o experimento completo
python3 bench/run_experiment.py pilot
python3 bench/run_experiment.py run         # 80 execuções, ~3h50 (desenho em bench/experiment.toml); retomável: rode de novo para continuar
```

Antes de rodar o experimento completo, controle o ambiente:
- **Feche outros aplicativos e pare outros containers.** O runner avisa quando encontra containers em execução.
- **Mantenha o notebook na tomada** e evite usar a máquina durante as execuções.
- **Fixe a frequência da CPU. Isto é essencial para as métricas de CPU.** Com o governor `powersave` (o padrão do `intel_pstate`), a frequência varia de 0,8 a 5 GHz conforme a carga. Na calibração, a CPU medida da aplicação *caiu* de 1,0 para 0,6 núcleo quando a carga subiu de 1800 para 3600 req/s: com mais carga, o processador sobe o clock e cada requisição custa menos tempo de CPU. Para fixar:
  ```bash
  sudo cpupower frequency-set -g performance        # ou: echo performance | sudo tee /sys/devices/system/cpu/cpu*/cpufreq/scaling_governor
  echo 1 | sudo tee /sys/devices/system/cpu/intel_pstate/no_turbo   # opcional: sem turbo, o clock fica estável (e menor)
  ```
  Depois das execuções, volte ao padrão: governor `powersave` e `no_turbo` igual a 0. O runner registra o governor em `results/raw/environment.json` e avisa quando ele não é `performance`.

Resultados: `results/raw/<arquitetura>/<cenário>/r<taxa>/rep<NN>/`, com os arquivos:
- `run.json`: tempos, boot e consistência;
- `summary.json`: k6;
- `stats.csv`: CPU e memória por container a 1 Hz;
- `k6.log`.

## Analisar

```bash
python3 -m venv analysis/.venv && analysis/.venv/bin/pip install -r analysis/requirements.txt
analysis/.venv/bin/python analysis/aggregate.py   # -> analysis/out/runs.csv
analysis/.venv/bin/python analysis/stats.py       # -> analysis/out/tests.md, tests.csv, descriptive.csv
analysis/.venv/bin/python analysis/plots.py       # -> analysis/out/figures/*.png
npm run metrics:static                            # -> metrics/static/out/summary.md
```

Para analisar o piloto, use `--raw results/pilot` no `aggregate.py`.

## Rotas da API (iguais nas duas arquiteturas)

| Método e rota | Módulo | Descrição |
|---|---|---|
| `GET /products?page&size` | Catálogo | listagem paginada |
| `GET /products/:id` | Catálogo | detalhe |
| `GET /inventory/:productId` | Estoque | disponível e reservado |
| `POST /orders` | Pedidos | checkout: cotação → reserva → `PENDING` → evento `order.created` |
| `GET /orders/:id` | Pedidos | estado: `PENDING` → `PAID` ou `CANCELLED`, assíncrono |
| `GET /notifications?orderId=` | Notificações | eventos registrados para o pedido |

Regras do pagamento simulado (determinísticas):
- recusa clientes cujo id começa com `blocked-`;
- recusa pedidos acima de `PAYMENT_LIMIT_CENTS` (padrão R$ 10.000);
- `PAYMENT_DELAY_MS` adiciona uma latência artificial de gateway.
