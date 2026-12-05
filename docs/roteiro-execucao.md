# Roteiro de execução do experimento

Passo a passo para rodar o desenho mínimo viável (80 execuções) sem imprevistos. O desenho e as justificativas estão em [desenho-experimental.md](desenho-experimental.md).

**Tempo total: cerca de 5 horas.** A maior parte é o passo 6 (~3h50), que roda sozinho; você só precisa estar presente nos passos 1 a 5 (~45 min) e no final.

| Passo | O que faz | Tempo | Você precisa estar presente? |
|---|---|---|---|
| 1 | Testes rápidos | 5 min | sim |
| 2 | Equivalência funcional (e2e) | 10 min | sim |
| 3 | Preparar a máquina | 2 min | sim (senha do sudo) |
| 4 | Confirmar as taxas com o governor novo | até 20 min | sim (uma decisão) |
| 5 | Piloto com a configuração final | 10 min | sim |
| 6 | Experimento | ~3h50 | **não**: deixe a máquina sozinha |
| 7 | Conferir as execuções | 1 min | sim |
| 8 | Restaurar a máquina | 1 min | sim |
| 9 | Análise | 5 min | sim |

## Antes de começar

- Notebook na tomada.
- Tenha este roteiro aberto no celular ou impresso: a partir do passo 4, o VS Code e o navegador devem estar fechados.
- Use o **Terminal do GNOME** a partir do passo 4, não o terminal integrado do VS Code (fechar o VS Code mataria o experimento).
- **Não altere o código depois do passo 2.** As imagens Docker testadas no e2e são as que serão medidas; se mudar algo, refaça a partir do passo 2.

## 1. Testes rápidos (5 min)

```bash
cd ~/Projetos/faculdade/es-experimental
nvm use                 # Node 24 (o Node padrão do shell é o 20, que não serve)
npm test
npm run lint:arch
```

**Esperado:** todos os testes passam, e o `lint:arch` termina sem violações.

## 2. Equivalência funcional (10 min)

```bash
npm run up:micro && npm run test:e2e; npm run down:micro
npm run up:monolith && npm run test:e2e; npm run down:monolith
```

O `up` reconstrói as imagens, e o `;` garante que a pilha é derrubada mesmo se algum teste falhar.

**Esperado:** a mesma suíte passa inteira nas duas arquiteturas. **Se falhar em qualquer uma, pare aqui**: sem equivalência funcional, uma diferença medida pode vir de comportamento diferente e não da arquitetura.

## 3. Preparar a máquina (2 min)

Feche o navegador, o VS Code e outros programas. No Terminal do GNOME:

```bash
cd ~/Projetos/faculdade/es-experimental
bench/prepare_host.sh
```

O script pede a senha do sudo e faz quatro coisas, todas reversíveis pelo passo 8:
- confere se o notebook está na tomada;
- para os outros containers (`maestro-*`, `spalla-*`) sem apagar dados;
- desliga a suspensão automática do GNOME (hoje ele suspende depois de 15 min sem uso na tomada, o que mataria o experimento);
- fixa o governor da CPU em `performance`.

**Esperado:** no resumo final, `governor da CPU: performance`, `suspensão automática (AC): 'nothing'` e `outros containers rodando: 0`.

## 4. Confirmar as taxas com o governor novo (até 20 min)

As taxas foram calibradas com o governor `powersave`. Estes comandos medem de novo onde cada arquitetura satura, agora na condição do experimento. Cada comando para sozinho quando encontra a saturação.

```bash
python3 bench/run_experiment.py calibrate --arch microservices --scenario browse   --rates 3000,3500,4000,4500 --out results/calibration-performance
python3 bench/run_experiment.py calibrate --arch microservices --scenario checkout --rates 750,900,1050,1200   --out results/calibration-performance
python3 bench/run_experiment.py calibrate --arch monolith      --scenario checkout --rates 750,900,1050,1200   --out results/calibration-performance
```

Cada comando imprime uma linha por taxa e, quando satura, a mensagem `saturou (...); parando.`

**Decisão:**

| Cenário | Mantenha as taxas se... | Senão |
|---|---|---|
| Navegação | os microsserviços **não** saturarem em 3000 nem em 3500 | ajuste `browse` |
| Checkout | **nenhuma** das duas arquiteturas saturar em 750 nem em 900 | ajuste `checkout` |

Para ajustar, use a arquitetura que saturou primeiro e chame de **L** a última taxa que ela atendeu sem saturar:
- taxa alta = 80% de L, arredondada para baixo (múltiplo de 250 na navegação, de 50 no checkout);
- taxa baixa = 1/3 da alta, arredondada do mesmo jeito.

Por exemplo, se o checkout saturar em 900, L = 750: alta = 600 e baixa = 200. Edite `[rates]` em `bench/experiment.toml` e a tabela "Taxas de chegada" do desenho experimental. Se o checkout saturar já em 750, rode a calibração com `--rates 400,500,600,700` e aplique a mesma regra.

**Anote para o artigo:** a primeira taxa que saturou em cada caso. Se nenhuma saturou, anote "acima de 4500" ou "acima de 1200".

## 5. Piloto com a configuração final (10 min)

Uma repetição curta de cada uma das 8 células, para validar tudo antes das horas de execução:

```bash
python3 bench/run_experiment.py pilot --out results/pilot-final
python3 bench/check_runs.py results/pilot-final
analysis/.venv/bin/python analysis/aggregate.py --raw results/pilot-final --out results/pilot-final/analysis
```

**Esperado:**
- o piloto termina com `piloto concluído: 8 ok, 0 com erro`;
- o `check_runs.py` termina com `Tudo certo.`;
- o `aggregate.py` informa `8 execuções consolidadas`.

**Se não der certo:**
- `execução com erro`: rode o mesmo comando do piloto de novo (ele refaz só o que falhou). Se a mesma célula falhar duas vezes, veja o `k6.log` e o campo `error` do `run.json` dela.
- `SATURAÇÃO` numa taxa alta: volte ao passo 4 e aplique a regra de ajuste.
- `governor registrado = powersave`: o passo 3 não foi feito ou o computador reiniciou. Rode `bench/restore_host.sh`, depois `bench/prepare_host.sh`, e repita o piloto.

## 6. Experimento (~3h50)

No Terminal do GNOME:

```bash
cd ~/Projetos/faculdade/es-experimental
mkdir -p results/raw
systemd-inhibit --what=sleep:idle:handle-lid-switch --why="experimento monolito x microsservicos" \
  python3 bench/run_experiment.py run 2>&1 | tee -ia results/raw/execucao.log
```

- O `systemd-inhibit` impede o sistema de suspender enquanto o experimento roda.
- O `tee` grava tudo em `results/raw/execucao.log`, inclusive as falhas, que o artigo precisa relatar.
- A primeira linha mostra `experimento: 80 execuções, 0 já concluídas; estimativa ≈ ...`. A estimativa do runner é conservadora (~4h); pelo piloto, o tempo real fica perto de 3h50.
- Cada execução imprime uma linha `[i/80] ... ok rate=... erro=0.00% descartadas=0 (restam ≈ ...)`.

**Depois de iniciar:** não use o computador. Deixe a tampa aberta, para ventilar melhor, e o carregador ligado. Não feche o terminal.

**Se algo interromper** (Ctrl+C, terminal fechado, queda de energia, reinício):
1. Se o computador reiniciou, rode `bench/restore_host.sh` e depois `bench/prepare_host.sh`. O reinício volta o governor para `powersave` e religa os outros containers.
2. Remova um gerador de carga que tenha ficado para trás: `docker rm -f shop-micro-k6 shop-monolith-k6 2>/dev/null`.
3. Rode **o mesmo comando** do passo 6. Ele pula as execuções concluídas e continua o log no mesmo arquivo.

Uma linha com `ERRO` no meio da execução não exige ação imediata: no final aparece `N com erro (rode de novo para repetir as que falharam)`. Rode o mesmo comando de novo para refazê-las.

## 7. Conferir as execuções (1 min)

```bash
python3 bench/check_runs.py
grep -c "ERRO" results/raw/execucao.log    # execuções que falharam e foram refeitas (relatar no artigo)
```

**Esperado:** `execuções ok: 80 de 80 previstas` e `Tudo certo.`

- `INCOMPLETA`: rode o comando do passo 6 de novo.
- `SATURAÇÃO` numa taxa alta: não é falha do aparato, é um resultado (Q2: a arquitetura não atendeu a carga oferecida). Relate no artigo com a taxa de erro e as iterações descartadas.
- `PENDENTES`: pedidos que não ficaram consistentes em 60 s. Também é um resultado (Q3); relate quantos.

## 8. Restaurar a máquina (1 min)

```bash
bench/restore_host.sh
```

Volta o governor e o perfil de energia, religa a suspensão automática do GNOME e os containers `maestro-*` e `spalla-*`.

## 9. Análise (5 min)

```bash
analysis/.venv/bin/python analysis/aggregate.py   # -> analysis/out/runs.csv
analysis/.venv/bin/python analysis/stats.py       # -> analysis/out/tests.md, tests.csv, descriptive.csv
analysis/.venv/bin/python analysis/plots.py       # -> analysis/out/figures/*.png
```

As métricas estáticas (Q5) já estão em `metrics/static/out/summary.md` e continuam válidas, porque o código não mudou depois de geradas. Se o código mudar, rode `npm run metrics:static`.

## O que vai para o artigo

| Seção do artigo | Fonte |
|---|---|
| Objetivo, questões e hipóteses | desenho experimental, seções 1 e 2 |
| Variáveis, desenho e protocolo | desenho experimental, seções 3 e 4 |
| Desvios do protocolo planejado | desenho experimental, seção 7 |
| Ambiente (CPU, kernel, Docker, imagens, governor, configuração) | `results/raw/environment.json` |
| Taxas como porcentagem da saturação | passo 4 (`results/calibration-performance/`) |
| Checagens de manipulação e execuções refeitas | passo 7 |
| Resultados Q1 a Q4: mediana, Δ %, IC 95%, teste, p (Holm), A12 | `analysis/out/tests.md` e `analysis/out/figures/` |
| Estatística descritiva completa | `analysis/out/descriptive.csv` |
| Resultados Q5 | `metrics/static/out/summary.md` |
| Sensibilidade (menor efeito detectável) | desenho experimental, seção 5 |
| Ameaças à validade | desenho experimental, seção 6 |

**Pacote de replicação:** `results/raw/`, `analysis/out/` e `metrics/static/out/` estão no `.gitignore`. Para o artigo, compacte essas pastas junto com o restante de `results/` e o repositório e publique num repositório de dados (Zenodo ou figshare, por exemplo), citando o DOI no texto.
