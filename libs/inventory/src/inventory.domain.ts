import { OrderLine, ReservationResult } from '@app/contracts';

/** Soma quantidades do mesmo produto e ordena por productId (a ordem fixa dos locks evita deadlocks). */
export function aggregateLines(lines: OrderLine[]): OrderLine[] {
  const totals = new Map<number, number>();
  for (const line of lines) totals.set(line.productId, (totals.get(line.productId) ?? 0) + line.quantity);
  return [...totals.entries()].sort(([a], [b]) => a - b).map(([productId, quantity]) => ({ productId, quantity }));
}

/** Decide se todas as linhas podem ser atendidas com o estoque disponível (tudo ou nada). */
export function checkAvailability(
  lines: OrderLine[],
  stock: ReadonlyMap<number, number>,
): ReservationResult {
  for (const line of lines) {
    const available = stock.get(line.productId);
    if (available === undefined) return { ok: false, reason: 'UNKNOWN_PRODUCT', productId: line.productId };
    if (available < line.quantity) return { ok: false, reason: 'INSUFFICIENT_STOCK', productId: line.productId };
  }
  return { ok: true };
}
