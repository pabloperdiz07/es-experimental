import { normalizeLines, priceLines, UnknownProductError } from './orders.domain';

describe('orders.domain', () => {
  describe('normalizeLines', () => {
    it('soma quantidades do mesmo produto e ordena por productId', () => {
      expect(
        normalizeLines([
          { productId: 7, quantity: 1 },
          { productId: 3, quantity: 2 },
          { productId: 7, quantity: 4 },
        ]),
      ).toEqual([
        { productId: 3, quantity: 2 },
        { productId: 7, quantity: 5 },
      ]);
    });
  });

  describe('priceLines', () => {
    const quotes = [
      { productId: 1, name: 'A', priceCents: 1_999 },
      { productId: 2, name: 'B', priceCents: 500 },
    ];

    it('calcula o total em centavos', () => {
      const result = priceLines(
        [
          { productId: 1, quantity: 3 },
          { productId: 2, quantity: 2 },
        ],
        quotes,
      );
      expect(result.totalCents).toBe(3 * 1_999 + 2 * 500);
      expect(result.items).toEqual([
        { productId: 1, quantity: 3, unitPriceCents: 1_999 },
        { productId: 2, quantity: 2, unitPriceCents: 500 },
      ]);
    });

    it('rejeita produtos sem cotação', () => {
      expect(() => priceLines([{ productId: 99, quantity: 1 }], quotes)).toThrow(UnknownProductError);
    });
  });
});
