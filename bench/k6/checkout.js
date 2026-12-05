// Cenário 2: checkout (escrita, atravessa Catálogo → Estoque → Pedidos → Pagamentos → Notificações).
import { buildOptions, checkout } from './lib.js';

export { handleSummary } from './lib.js';

export const options = buildOptions(['POST /orders']);

export default function () {
  checkout();
}
