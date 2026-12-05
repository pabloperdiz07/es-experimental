import { aggregateLines, checkAvailability } from './inventory.domain';

describe('inventory.domain', () => {
  it('agrega e ordena as linhas (ordem fixa de locks)', () => {
    expect(
      aggregateLines([
        { productId: 9, quantity: 1 },
        { productId: 2, quantity: 1 },
        { productId: 9, quantity: 2 },
      ]),
    ).toEqual([
      { productId: 2, quantity: 1 },
      { productId: 9, quantity: 3 },
    ]);
  });

  const stock = new Map([
    [1, 10],
    [2, 0],
  ]);

  it('aceita quando há estoque para todas as linhas', () => {
    expect(checkAvailability([{ productId: 1, quantity: 10 }], stock)).toEqual({ ok: true });
  });

  it('recusa por estoque insuficiente', () => {
    expect(
      checkAvailability(
        [
          { productId: 1, quantity: 1 },
          { productId: 2, quantity: 1 },
        ],
        stock,
      ),
    ).toEqual({ ok: false, reason: 'INSUFFICIENT_STOCK', productId: 2 });
  });

  it('recusa produto sem estoque cadastrado', () => {
    expect(checkAvailability([{ productId: 3, quantity: 1 }], stock)).toEqual({
      ok: false,
      reason: 'UNKNOWN_PRODUCT',
      productId: 3,
    });
  });
});
