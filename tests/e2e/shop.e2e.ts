import { setTimeout as sleep } from 'node:timers/promises';
import type { NotificationView, OrderView, Page, ProductView, StockView } from '@app/contracts';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:8080';
const SCARCE_PRODUCT = 1000; // seed: estoque inicial 10

async function call<T = unknown>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const isJson = res.headers.get('content-type')?.includes('application/json') ?? false;
  return { status: res.status, body: (isJson && text ? JSON.parse(text) : text) as T };
}

async function stockOf(productId: number): Promise<StockView> {
  const res = await call<StockView>('GET', `/inventory/${productId}`);
  expect(res.status).toBe(200);
  return res.body;
}

/** Espera o desfecho assíncrono do pagamento (coreografia por eventos). */
async function waitForFinalStatus(orderId: string, timeoutMs = 15_000): Promise<OrderView> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const res = await call<OrderView>('GET', `/orders/${orderId}`);
    expect(res.status).toBe(200);
    if (res.body.status !== 'PENDING') return res.body;
    if (Date.now() > deadline) throw new Error(`pedido ${orderId} continua PENDING após ${timeoutMs} ms`);
    await sleep(100);
  }
}

async function waitForNotifications(orderId: string, expected: string[], timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const res = await call<NotificationView[]>('GET', `/notifications?orderId=${orderId}`);
    expect(res.status).toBe(200);
    const events = res.body.map((n) => n.event).sort();
    if (expected.every((e) => events.includes(e))) return;
    if (Date.now() > deadline) throw new Error(`notificações de ${orderId}: ${events.join(',')}`);
    await sleep(100);
  }
}

describe(`Loja (equivalência funcional) @ ${BASE_URL}`, () => {
  describe('catálogo', () => {
    it('lista produtos paginados', async () => {
      const res = await call<Page<ProductView>>('GET', '/products?page=2&size=10');
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(1000);
      expect(res.body.items).toHaveLength(10);
      expect(res.body.items[0].id).toBe(11);
    });

    it('detalha um produto e devolve 404 para inexistente', async () => {
      const ok = await call<ProductView>('GET', '/products/42');
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({ id: 42, sku: 'SKU-00042' });
      expect(ok.body.priceCents).toBeGreaterThan(0);

      expect((await call('GET', '/products/99999')).status).toBe(404);
    });
  });

  describe('fronteira', () => {
    it('não expõe rotas internas pelo gateway', async () => {
      const res = await call('POST', '/internal/catalog/prices', { productIds: [1] });
      expect(res.status).toBe(404);
    });
  });

  describe('checkout', () => {
    it('valida o corpo da requisição (400)', async () => {
      expect((await call('POST', '/orders', { customerId: 'c-1', items: [] })).status).toBe(400);
      expect((await call('POST', '/orders', { customerId: 'c-1', items: [{ productId: 1, quantity: 0 }] })).status).toBe(400);
    });

    it('recusa produto inexistente (422)', async () => {
      const res = await call('POST', '/orders', { customerId: 'c-1', items: [{ productId: 5000, quantity: 1 }] });
      expect(res.status).toBe(422);
    });

    it('aprova o pagamento, baixa o estoque e notifica', async () => {
      const before = await stockOf(7);
      const product = (await call<ProductView>('GET', '/products/7')).body;

      const created = await call<OrderView>('POST', '/orders', {
        customerId: 'cliente-e2e',
        items: [
          { productId: 7, quantity: 2 },
          { productId: 7, quantity: 1 },
        ],
      });
      expect(created.status).toBe(201);
      expect(created.body.status).toBe('PENDING');
      expect(created.body.totalCents).toBe(3 * product.priceCents);
      expect(created.body.items).toEqual([{ productId: 7, quantity: 3, unitPriceCents: product.priceCents }]);

      const final = await waitForFinalStatus(created.body.id);
      expect(final.status).toBe('PAID');

      await waitForNotifications(created.body.id, ['order.created', 'payment.approved']);
      const after = await stockOf(7);
      expect(after.available).toBe(before.available - 3);
      expect(after.reserved).toBe(before.reserved);
    });

    it('cancela quando o pagamento é recusado e devolve o estoque', async () => {
      const before = await stockOf(8);
      const created = await call<OrderView>('POST', '/orders', {
        customerId: 'blocked-e2e',
        items: [{ productId: 8, quantity: 5 }],
      });
      expect(created.status).toBe(201);

      const final = await waitForFinalStatus(created.body.id);
      expect(final.status).toBe('CANCELLED');
      expect(final.rejectionReason).toBe('CUSTOMER_BLOCKED');

      await waitForNotifications(created.body.id, ['order.created', 'payment.rejected']);
      expect(await stockOf(8)).toMatchObject({ available: before.available, reserved: before.reserved });
    });

    it('recusa quantidade acima do estoque (409)', async () => {
      const { available } = await stockOf(SCARCE_PRODUCT);
      const res = await call<{ reason: string; productId: number }>('POST', '/orders', {
        customerId: 'c-1',
        items: [{ productId: SCARCE_PRODUCT, quantity: available + 1 }],
      });
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ ok: false, reason: 'INSUFFICIENT_STOCK', productId: SCARCE_PRODUCT });
    });

    it('não vende além do estoque sob concorrência', async () => {
      const { available } = await stockOf(SCARCE_PRODUCT);
      const attempts = available + 10;
      const results = await Promise.all(
        Array.from({ length: attempts }, (_, i) =>
          call('POST', '/orders', { customerId: `concorrente-${i}`, items: [{ productId: SCARCE_PRODUCT, quantity: 1 }] }),
        ),
      );
      const statuses = results.map((r) => r.status);
      expect(statuses.filter((s) => s === 201)).toHaveLength(available);
      expect(statuses.filter((s) => s === 409)).toHaveLength(10);

      await sleep(1_000);
      expect(await stockOf(SCARCE_PRODUCT)).toMatchObject({ available: 0 });
    });
  });
});
