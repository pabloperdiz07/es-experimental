// Cenário 1: navegação no catálogo (somente leitura, um único módulo).
import { browse, buildOptions } from './lib.js';

export { handleSummary } from './lib.js';

export const options = buildOptions(['GET /products', 'GET /products/:id']);

export default function () {
  browse();
}
