# Desenho experimental: monólito modular × microsserviços

## 1. Objetivo (GQM)

**Analisar** duas arquiteturas de software (monólito modular e microsserviços)
**com o propósito de** compará-las
**com respeito a** desempenho sob carga, uso de recursos computacionais e manutenibilidade estática
**do ponto de vista do** arquiteto de software
**no contexto de** uma aplicação de e-commerce implementada nas duas arquiteturas e executada num único host com Docker.

| Questão | Métricas |
|---|---|
| Q1. A arquitetura afeta a latência percebida pelo cliente? | latência p50, p95 e p99 por requisição (k6) |
| Q2. A arquitetura afeta a capacidade de atender carga? | vazão atingida; taxa de erro; iterações descartadas |
| Q3. A arquitetura afeta o tempo até o sistema ficar consistente? | tempo entre criar o pedido e aplicar o pagamento (p50, p95 e p99, pelos timestamps do banco) |
| Q4. A arquitetura afeta o consumo de recursos? | CPU média (núcleos) e memória média e de pico, da camada de app e do total; memória ociosa; tempo de inicialização |
| Q5. A arquitetura afeta a manutenibilidade? | LOC por categoria; complexidade ciclomática; Ca, Ce e instabilidade; duplicação; dependências entre processos; unidades implantáveis; configuração |

## 2. Hipóteses

Para cada métrica *m*, cenário *s* e taxa *r*:

- **H0(m, s, r):** a distribuição de *m* é a mesma no monólito modular e nos microsserviços.
- **H1(m, s, r):** as distribuições diferem (teste bilateral).

Para as métricas que não dependem de carga (tempo de inicialização, boot e memória ociosa), as hipóteses usam todas as execuções juntas.

## 3. Variáveis

| Tipo | Variável | Níveis / descrição |
|---|---|---|
| Independente (fator principal) | Arquitetura | monólito modular; microsserviços |
| Independente (bloqueio) | Cenário de carga | navegação (somente leitura, sem chamadas entre serviços); checkout (escrita, coreografia entre os 5 módulos) |
| Independente (bloqueio) | Taxa de chegada | 2 níveis por cenário, calibrados antes do experimento: baixa (~25–30%) e alta (~75–85% da saturação do tratamento mais fraco) |
| Dependentes | ver as métricas da seção 1 | — |
| Controladas | código de domínio, contrato HTTP, DDL e seed do banco, versão do Node/NestJS/TypeORM, imagens Docker fixadas por versão, orçamento de CPU e memória da camada de app, total de conexões ao banco, nível de log, ponto de entrada (NGINX) | iguais nos dois tratamentos |

### Como a arquitetura é isolada como única variável

1. **Núcleo compartilhado.**
   - Os cinco módulos de domínio (`libs/`) são o mesmo código nas duas arquiteturas.
   - As aplicações (`apps/monolith` e `apps/microservices/<serviço>`) só compõem os módulos e escolhem os adaptadores:
     - portas síncronas: chamada local no monólito, HTTP com keep-alive nos microsserviços;
     - eventos: dispatcher em processo no monólito, RabbitMQ com *publisher confirms* nos microsserviços.
2. **Mesmo contrato e mesmo ponto de entrada.** O NGINX fica na frente das duas versões, na porta 8080 e com as mesmas rotas. A suíte e2e (`tests/e2e`) roda igual contra as duas e comprova a equivalência funcional.
3. **Mesmo orçamento de recursos.** A camada de aplicação recebe 4 CPUs e 2 GB nas duas versões.
   - Monólito: 1 container com 4 workers (`node:cluster`).
   - Microsserviços: 1 + 1 + 1 + 0,5 + 0,5 CPU, 400 MB cada.
   - O pool de conexões ao banco soma 40 nos dois casos.
4. **Mesma infraestrutura de dados.**
   - Há um único servidor PostgreSQL. O monólito usa um schema por módulo; os microsserviços usam um database por serviço.
   - O PostgreSQL e o RabbitMQ guardam o estado em tmpfs, pela mesma regra.
5. **Isolamento de CPU.** Cada camada tem núcleos próprios via `cpuset`:
   - banco: 0–3;
   - app: 4–11;
   - borda e broker: 12–15;
   - gerador de carga: 16–21 (E-cores);
   - coletor: 22–23.

## 4. Projeto do experimento

- **Fatorial completo:** 2 arquiteturas × 2 cenários × 2 taxas, com 10 repetições por célula (80 execuções, ≈ 3h50 de máquina). É a versão reduzida do desenho planejado; os desvios e seus motivos estão na seção 7.
- **Ordem das execuções:** totalmente aleatória (semente fixa em `bench/experiment.toml`), para diluir a deriva temporal do host (temperatura, processos de fundo) entre os tratamentos.
- **Independência:** cada execução recria a pilha do zero, com banco novo e containers novos.
- **Carga em modelo aberto:** executor `constant-arrival-rate` do k6. A taxa de chegada não diminui quando o sistema fica lento, o que evita a "omissão coordenada", em que o sistema mais lento recebe menos carga.

### Taxas de chegada

| Cenário | Baixa | Alta | Saturação do tratamento mais fraco (calibração de 04/12/2026) |
|---|---:|---:|---|
| Navegação | 1000 req/s | 3000 req/s | microsserviços, ~3900 req/s (catalog-service no teto de 1 CPU) |
| Checkout | 250 req/s | 750 req/s | as duas arquiteturas, entre 800 e 1200 req/s (PostgreSQL perto do teto de 2 CPUs) |

A calibração original foi feita com o governor `powersave`. Antes do experimento, a saturação é medida de novo com o governor `performance`, que é a condição do experimento (`results/calibration-performance/`, passo 4 do [roteiro de execução](roteiro-execucao.md)). As taxas só são reduzidas se a alta passar de ~85% da nova saturação; no artigo, cada taxa é relatada em valor absoluto e como porcentagem da saturação medida nessa confirmação.

**Confirmação com `performance` (05/12/2026).** Nenhuma arquitetura saturou nas taxas que decidiriam o ajuste (3000 e 3500 na navegação; 750 e 900 no checkout), então as taxas foram mantidas. *L* é a maior taxa atendida sem saturar e sem salto de latência.

| Cenário | Tratamento mais fraco | Primeira taxa com saturação ou joelho | *L* | Baixa / alta em % de *L* | Gargalo observado |
|---|---|---|---:|---:|---|
| Navegação | microsserviços | 4500 req/s: p95 de 1,0 para 262 ms, 0,46% de iterações descartadas (abaixo do critério de 1%) | 4000 | 25% / 75% | catalog-service a 0,75 núcleo (cota de 1 CPU) |
| Checkout | microsserviços | 1200 req/s: 3,9% de iterações descartadas, p50 de 755 ms | 1050 | 24% / 71% | PostgreSQL a 1,9 núcleo (cota de 2 CPUs) |
| Checkout | monólito | não saturou até 1200 req/s (p99 de 95 ms em 1200) | > 1200 | — | PostgreSQL a 1,45 núcleo em 1200 |

A taxa alta do checkout ficou em 71% de *L*, um pouco abaixo da faixa planejada (75–85%), porque o governor `performance` aumentou a capacidade; a regra de ajuste só previa reduzir as taxas, não aumentar.

### Protocolo de cada execução (`bench/run_experiment.py`)

1. Derrubar qualquer pilha anterior (`down -v`).
2. Subir a infraestrutura (PostgreSQL e, nos microsserviços, RabbitMQ) e esperar os healthchecks.
3. Subir a camada de aplicação e medir o tempo até todos os healthchecks passarem (`startup_s`). Ler o tempo de boot de cada processo pela linha `{"event":"ready"}`.
4. Subir o gateway.
5. Iniciar o coletor de recursos (API do Docker, 1 Hz) e amostrar 10 s em repouso (memória ociosa).
6. Rodar o k6: 30 s de aquecimento e depois 2 min de medição, à mesma taxa. Só a janela de medição entra nas métricas.
7. Esperar os pedidos da janela saírem de `PENDING` (até 60 s) e calcular o tempo até consistência no banco.
8. Derrubar a pilha.

### Cenários de carga (`bench/k6/`)

- **Navegação:** 30% `GET /products?page=…`, 70% `GET /products/:id`.
- **Checkout:** `POST /orders` com 1–3 itens de 1–3 unidades. 10% dos clientes são "bloqueados": o pagamento é recusado e o estoque é devolvido (compensação).
- **Misto** (fora desta execução; ver seção 7): 70% navegação, 20% `GET /orders/:id` (pedidos criados no `setup`) e 10% checkout. O script continua em `bench/k6/mixed.js` para replicações.

Os dois cenários foram escolhidos para isolar o mecanismo arquitetural: na navegação, cada requisição é atendida por um único módulo (nos microsserviços, NGINX → catalog-service, sem chamadas entre serviços); no checkout, cada pedido atravessa duas chamadas HTTP síncronas (Pedidos → Catálogo e Estoque) e uma coreografia de eventos (Pagamentos, Estoque, Notificações).

## 5. Análise

Scripts em `analysis/`:
1. `aggregate.py` consolida uma linha por execução (`runs.csv`).
2. `stats.py` faz, para cada métrica, cenário e taxa:
   - Shapiro-Wilk em cada grupo;
   - t de Welch se ambos forem normais, senão Mann-Whitney U;
   - tamanho de efeito de Vargha-Delaney (A12), com as faixas desprezível, pequeno, médio e grande;
   - intervalo de confiança de 95% da diferença relativa das medianas (bootstrap percentil, 10 000 reamostragens, semente fixa);
   - correção de Holm sobre a família de testes (α = 0,05).

   Saídas: `tests.csv`, `tests.md` e `descriptive.csv` (mediana, IQR, média e desvio padrão).
3. `plots.py` gera as figuras: métrica × carga (mediana e IQR), boxplots e métricas independentes de carga.

As métricas estáticas (`metrics/static/`) são determinísticas: há uma medida por arquitetura, sem inferência estatística.

### Família de testes e sensibilidade

A família de Holm tem **41 comparações**: 9 métricas × 2 taxas na navegação, 10 métricas × 2 taxas no checkout (inclui o tempo até consistência) e 3 métricas independentes de carga. Comparações em que as duas arquiteturas têm valores constantes e iguais (por exemplo, taxa de erro zero) entram na família com p = 1, o que torna a correção mais conservadora.

Com 10 repetições por grupo, o menor efeito detectável é:

| Teste | Passo mais exigente do Holm (α/41 ≈ 0,0012) | Passo menos exigente (α = 0,05) |
|---|---|---|
| Mann-Whitney U (aproximação normal do SciPy para n > 8) | A12 ≥ 0,94 ou ≤ 0,06 (no máximo 6 dos 100 pares invertidos) | A12 ≥ 0,77 ou ≤ 0,23 |
| t de Welch, poder de 0,8 | d de Cohen ≥ 2,14 | d de Cohen ≥ 1,33 |

O desenho, portanto, detecta com segurança **efeitos grandes**. Um resultado não significativo não é evidência de equivalência; por isso o A12 e o intervalo de confiança são relatados para todas as comparações. Com 7 repetições ou menos, o Mann-Whitney não conseguiria passar no passo mais exigente nem com separação total entre os grupos; 10 repetições deixam margem para sobreposição parcial e para a perda de até 2 execuções por célula.

### Checagens de manipulação

`bench/check_runs.py` confere, para cada execução e célula, se a carga planejada foi de fato aplicada e medida:
- governor `performance` registrado no ambiente;
- todas as células com as 10 repetições concluídas;
- taxa de erro e iterações descartadas na janela de medição (acima de 1% indica saturação, ou seja, carga oferecida não atendida);
- pedidos ainda `PENDING` depois da espera de 60 s.

O artigo relata o resultado dessas checagens e o número de execuções que falharam e foram refeitas (registrado no log da execução, `results/raw/execucao.log`).

## 6. Ameaças à validade

### Validade interna

- **Código compartilhado.** Ele maximiza a equivalência, mas não representa equipes independentes evoluindo cada serviço. As métricas estáticas medem o *custo arquitetural* (cola, infraestrutura, fronteiras), não diferenças de estilo de implementação.
- **Semântica de entrega diferente.**
  - O monólito entrega eventos em processo, sem durabilidade (*at-most-once*).
  - Os microsserviços usam fila durável com confirmação (*at-least-once*). Isso faz parte do custo de cada estilo, mas uma variante do monólito com outbox transacional seria outro tratamento.
  - Nas duas arquiteturas, a publicação acontece depois do commit, sem outbox.
- **Ruído do host.** Para reduzir (`bench/prepare_host.sh` aplica e `bench/restore_host.sh` desfaz):
  - parar outros containers e não usar o computador durante as execuções;
  - manter o notebook na tomada, com a suspensão automática desligada;
  - fixar o governor de CPU em `performance`. No piloto com `powersave`, a CPU medida do monólito no cenário misto *caiu* de 0,87 para 0,58 núcleo com o aumento da carga, enquanto a dos microsserviços subiu de 1,08 para 1,41: a variação de frequência não afeta as duas arquiteturas igualmente e, sem controle, enviesaria a Q4;
  - contar com a ordem aleatória e as 10 repetições.
- **Estados ociosos da CPU (identificado depois da execução).** O governor foi fixado, mas os estados ociosos (C-states, driver `intel_idle`) ficaram ligados; a latência de saída declarada vai de 1 µs (C1) a 127 µs (C2) e 1048 µs (C3). Em três das quatro curvas a latência *cai* quando a carga triplica (por exemplo, p95 do monólito na navegação: 1,35 ms em 1000 req/s e 0,73 ms em 3000 req/s), o que não se explica por fila e é compatível com núcleos que dormem mais fundo entre requisições em baixa carga. O efeito pode não ser igual nas duas arquiteturas: na navegação, o monólito divide as requisições entre 4 workers, e o catalog-service atende todas num só processo. A inversão do resultado da navegação entre 1000 e 3000 req/s deve ser lida com essa ressalva; uma replicação pode desligar os estados profundos (`cpupower idle-set -D 2`) como variável controlada.
- **Execuções refeitas.** Uma execução que falha é refeita ao retomar o runner. Se as falhas se concentrassem num tratamento, o conjunto final ficaria enviesado a favor das execuções que deram certo. O log da execução registra cada falha, e o artigo informa quantas houve por célula.
- **Configuração de clientes e da infraestrutura.** Padrões de bibliotecas e de containers podem penalizar uma arquitetura, ou o próprio aparato de medição, por detalhe e não por desenho. Dois casos encontrados na implementação e corrigidos:
  1. O amqplib vem com o algoritmo de Nagle ligado, o que somava ~40 ms a cada publicação. Foi corrigido com `noDelay`, que é a configuração usual em produção.
  2. O NGINX roda com limite de 1024 descritores por worker. Acima de ~3000 req/s em sobrecarga, o gateway congelava (`accept4: No file descriptors available`), e o resultado era zero requisições concluídas em vez de uma saturação gradual. Foi corrigido com `worker_rlimit_nofile` e `ulimits`.

  Keep-alive está ativo em todos os saltos HTTP.

### Validade externa

- **Host único.** Não há latência de rede real entre os serviços, então o custo das chamadas remotas fica subestimado. Extensão possível: injetar latência com `tc netem` na rede Docker como fator adicional.
- **Escala do domínio.** Há 5 módulos, 1000 produtos e Node.js/NestJS. Os resultados podem não se generalizar para outras linguagens, escalas ou topologias (por exemplo, escalonamento horizontal independente de serviços, que este desenho não explora).
- **Alocação fixa nos microsserviços.** A distribuição de CPU entre os serviços é fixa (1/1/1/0,5/0,5). Outra alocação poderia favorecer cenários diferentes.
- **Cargas cobertas.** Sem o cenário misto, o estudo não observa leitura e escrita disputando os mesmos serviços ao mesmo tempo. Com 2 taxas, o comportamento entre a baixa e a alta não é observado: uma degradação não linear entre os dois pontos aparece só como diferença entre eles.

### Validade de construto

- **Manutenibilidade.** É medida só por métricas estáticas (LOC, complexidade, acoplamento, duplicação), sem medir esforço humano de mudança.
- **Janela de recursos.** O coletor amostra a 1 Hz. A CPU usa o contador acumulado do cgroup, que é exato na janela; a memória de pico pode perder picos com menos de 1 s.
- **Saturação.** A vazão atingida só diverge da oferecida perto da saturação. Por isso as taxas são calibradas.
- **Janela de medição.** Com 2 min de medição, um evento passageiro raro (pausa longa de coleta de lixo, por exemplo) pesa mais no p99 de uma execução do que pesaria em 3 min. Mesmo na menor taxa, cada janela tem cerca de 30 mil requisições e 120 amostras de CPU e memória.

### Validade de conclusão

- Com 10 repetições por célula e 41 testes, a correção de Holm é conservadora: o desenho detecta efeitos grandes, e efeitos médios ou pequenos podem não aparecer (seção 5, "Família de testes e sensibilidade").
- O tamanho de efeito (A12) e o intervalo de confiança de 95% são reportados junto com o p-valor, para não confundir significância com relevância.

## 7. Desvios do protocolo planejado

O protocolo foi reduzido antes do início das medições, por restrição de tempo. Nenhuma execução do experimento principal tinha sido feita, então a redução não foi influenciada por resultados (o piloto, com 1 repetição por célula, serviu só para validar o aparato).

| Item | Planejado | Executado | Motivo | Impacto |
|---|---|---|---|---|
| Cenários | navegação, checkout, misto | navegação, checkout | O misto combina os outros dois; o contraste arquitetural (sem × com comunicação entre serviços) fica coberto pelos dois restantes | Validade externa (seção 6) |
| Taxas por cenário | 3 (~30%, ~60%, ~90%) | 2 (~25–30% e ~75–85%) | Manter os extremos preserva a tendência com a carga com menos execuções | O ponto intermediário da curva não é observado |
| Aquecimento + medição | 1 min + 3 min | 30 s + 2 min | Tempo; a calibração (15 s + 45 s) e o piloto (10 s + 30 s) não mostraram anomalias com janelas menores | Validade de construto (seção 6) |
| Repetições | 10 | 10 | Mantidas: abaixo de 8, o Mann-Whitney não alcança significância após Holm | — |
| Execuções | 180 (~13 h) | 80 (~3h50) | — | — |
