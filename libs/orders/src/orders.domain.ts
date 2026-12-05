import { OrderItemView, OrderLine, PriceQuote } from '@app/contracts';

export class UnknownProductError extends Error {
  constructor(readonly productIds: number[]) {
    super(`Produtos inexistentes: ${productIds.join(', ')}`);
  }
}

/** Junta linhas repetidas do mesmo produto e ordena por productId. */
export function normalizeLines(lines: OrderLine[]): OrderLine[] {
  const totals = new Map<number, number>();
  for (const line of lines) totals.set(line.productId, (totals.get(line.productId) ?? 0) + line.quantity);
  return [...totals.entries()].sort(([a], [b]) => a - b).map(([productId, quantity]) => ({ productId, quantity }));
}

/** Aplica as cotações do catálogo às linhas e calcula o total (em centavos, sem ponto flutuante). */
export function priceLines(
  lines: OrderLine[],
  quotes: PriceQuote[],
): { items: OrderItemView[]; totalCents: number } {
  const prices = new Map(quotes.map((q) => [q.productId, q.priceCents]));
  const missing = lines.filter((l) => !prices.has(l.productId)).map((l) => l.productId);
  if (missing.length > 0) throw new UnknownProductError(missing);

  const items = lines.map((l) => ({ productId: l.productId, quantity: l.quantity, unitPriceCents: prices.get(l.productId)! }));
  const totalCents = items.reduce((sum, i) => sum + i.quantity * i.unitPriceCents, 0);
  return { items, totalCents };
}
