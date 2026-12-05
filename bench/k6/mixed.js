// Cenário 3: misto 70/20/10: navegação, consulta de pedido e checkout.
import { browse, buildOptions, checkout, orderStatus } from './lib.js';

export { handleSummary } from './lib.js';

export const options = buildOptions(['GET /products', 'GET /products/:id', 'GET /orders/:id', 'POST /orders']);

/** Cria pedidos para o tráfego de consulta (fora da janela de medição). */
export function setup() {
  const orderIds = [];
  for (let i = 0; i < 200; i++) {
    const id = checkout();
    if (id) orderIds.push(id);
  }
  if (orderIds.length === 0) throw new Error('setup: nenhum pedido criado');
  return { orderIds };
}

export default function (data) {
  const r = Math.random();
  if (r < 0.7) browse();
  else if (r < 0.9) orderStatus(data.orderIds);
  else checkout();
}
