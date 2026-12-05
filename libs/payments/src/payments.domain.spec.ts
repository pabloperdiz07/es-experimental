import { decidePayment, PaymentPolicy } from './payments.domain';

describe('payments.domain', () => {
  const policy: PaymentPolicy = { limitCents: 10_000, blockedCustomerPrefix: 'blocked-', delayMs: 0 };

  it('aprova dentro do limite', () => {
    expect(decidePayment({ amountCents: 10_000, customerId: 'c-1' }, policy)).toEqual({ approved: true });
  });

  it('recusa acima do limite', () => {
    expect(decidePayment({ amountCents: 10_001, customerId: 'c-1' }, policy)).toEqual({
      approved: false,
      reason: 'LIMIT_EXCEEDED',
    });
  });

  it('recusa cliente bloqueado', () => {
    expect(decidePayment({ amountCents: 1, customerId: 'blocked-42' }, policy)).toEqual({
      approved: false,
      reason: 'CUSTOMER_BLOCKED',
    });
  });
});
