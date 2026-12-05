// Biblioteca comum dos cenários de carga. Parâmetros via variáveis de ambiente (definidas pelo runner):
//   BASE_URL  (padrão http://gateway:8080)  RATE (iterações/s)  WARMUP (ex.: 1m)  DURATION (ex.: 3m)  SEED
//
// Modelo de carga aberto (constant-arrival-rate): a taxa de chegada não depende da latência do sistema,
// então uma arquitetura mais lenta não "recebe menos carga". Iterações que não conseguem começar
// por falta de VUs aparecem como dropped_iterations (sinal de saturação).
import http from 'k6/http';
import { check, randomSeed } from 'k6';

export const BASE_URL = __ENV.BASE_URL || 'http://gateway:8080';
const RATE = Number(__ENV.RATE || 50);
const WARMUP = __ENV.WARMUP || '1m';
const DURATION = __ENV.DURATION || '3m';

// Mesma semente por VU em toda execução: as distribuições de requisições são idênticas entre tratamentos.
randomSeed(Number(__ENV.SEED || 42) * 1000 + __VU);

const PRODUCT_COUNT = 999; // o produto 1000 é o de estoque escasso dos testes e2e
const JSON_HEADERS = { 'Content-Type': 'application/json' };
let ordersPlaced = 0; // contador por VU (o k6 2.x não tem mais a global __ITER)

/** Opções comuns: aquecimento seguido da janela de medição, ambos à mesma taxa. */
export function buildOptions(requestNames) {
  const base = {
    executor: 'constant-arrival-rate',
    rate: RATE,
    timeUnit: '1s',
    preAllocatedVUs: Math.max(20, Math.ceil(RATE / 4)),
    maxVUs: Math.max(100, RATE), // comporta até ~1 s de latência média na taxa alvo
    gracefulStop: '5s',
  };
  // Limiares triviais só forçam o k6 a exportar as submétricas da janela de medição no summary.
  const thresholds = {
    'http_req_duration{scenario:measure}': ['max>=0'],
    'http_req_failed{scenario:measure}': ['rate>=0'],
    'http_reqs{scenario:measure}': ['count>=0'],
    'iterations{scenario:measure}': ['count>=0'],
    'dropped_iterations{scenario:measure}': ['count>=0'],
    'checks{scenario:measure}': ['rate>=0'],
  };
  for (const name of requestNames) thresholds[`http_req_duration{scenario:measure,name:${name}}`] = ['max>=0'];

  return {
    scenarios: {
      warmup: { ...base, duration: WARMUP },
      measure: { ...base, duration: DURATION, startTime: WARMUP },
    },
    thresholds,
    summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'],
    setupTimeout: '120s',
  };
}

function randomInt(min, max) {
  return min + Math.floor(Math.random() * (max - min + 1));
}

export function randomProductId() {
  return randomInt(1, PRODUCT_COUNT);
}

/** Navegação no catálogo: 30% listagem paginada, 70% detalhe de produto. */
export function browse() {
  if (Math.random() < 0.3) {
    const res = http.get(`${BASE_URL}/products?page=${randomInt(1, 50)}&size=20`, { tags: { name: 'GET /products' } });
    check(res, { 'GET /products 200': (r) => r.status === 200 });
  } else {
    const res = http.get(`${BASE_URL}/products/${randomProductId()}`, { tags: { name: 'GET /products/:id' } });
    check(res, { 'GET /products/:id 200': (r) => r.status === 200 });
  }
}

/**
 * Checkout: 1–3 itens, 1–3 unidades cada (total sempre abaixo do limite de pagamento).
 * 10% dos clientes são "bloqueados": o pagamento é recusado e o estoque, devolvido (exercita a compensação).
 */
export function checkout() {
  const items = [];
  const count = randomInt(1, 3);
  for (let i = 0; i < count; i++) items.push({ productId: randomProductId(), quantity: randomInt(1, 3) });
  const prefix = Math.random() < 0.1 ? 'blocked-' : 'cliente-';
  const res = http.post(
    `${BASE_URL}/orders`,
    JSON.stringify({ customerId: `${prefix}${__VU}-${ordersPlaced++}`, items }),
    { headers: JSON_HEADERS, tags: { name: 'POST /orders' } },
  );
  check(res, { 'POST /orders 201': (r) => r.status === 201 });
  return res.status === 201 ? res.json('id') : null;
}

export function orderStatus(orderIds) {
  const id = orderIds[randomInt(0, orderIds.length - 1)];
  const res = http.get(`${BASE_URL}/orders/${id}`, { tags: { name: 'GET /orders/:id' } });
  check(res, { 'GET /orders/:id 200': (r) => r.status === 200 });
}

/** Grava o summary completo para o runner e imprime uma linha resumida. */
export function handleSummary(data) {
  const m = (name) => (data.metrics[name] ? data.metrics[name].values : {});
  const lat = m('http_req_duration{scenario:measure}');
  const reqs = m('http_reqs{scenario:measure}');
  const failed = m('http_req_failed{scenario:measure}');
  const dropped = m('dropped_iterations{scenario:measure}');
  const line =
    `rate=${RATE}/s reqs=${reqs.count || 0} p50=${(lat.med || 0).toFixed(1)}ms ` +
    `p95=${(lat['p(95)'] || 0).toFixed(1)}ms p99=${(lat['p(99)'] || 0).toFixed(1)}ms ` +
    `erro=${((failed.rate || 0) * 100).toFixed(2)}% descartadas=${dropped.count || 0}\n`;
  // Instante do fim do teste (relógio do host): o runner usa para delimitar a janela de medição.
  const timing = JSON.stringify({ endMs: Date.now(), durationS: DURATION });
  return { '/out/summary.json': JSON.stringify(data, null, 2), '/out/timing.json': timing, stdout: line };
}
