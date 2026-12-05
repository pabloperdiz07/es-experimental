export const PAYMENT_POLICY = Symbol('PAYMENT_POLICY');

/** Regras do processador de pagamento simulado. Determinístico, para que as execuções sejam reproduzíveis. */
export interface PaymentPolicy {
  /** Valor máximo aprovado por pedido, em centavos. */
  limitCents: number;
  /** Clientes cujo id começa com este prefixo são recusados (simula antifraude). */
  blockedCustomerPrefix: string;
  /** Latência artificial do "gateway de pagamento", em ms (0 = desligado). */
  delayMs: number;
}

export type PaymentDecision = { approved: true } | { approved: false; reason: string };

export function decidePayment(
  input: { amountCents: number; customerId: string },
  policy: PaymentPolicy,
): PaymentDecision {
  if (input.customerId.startsWith(policy.blockedCustomerPrefix)) return { approved: false, reason: 'CUSTOMER_BLOCKED' };
  if (input.amountCents > policy.limitCents) return { approved: false, reason: 'LIMIT_EXCEEDED' };
  return { approved: true };
}
