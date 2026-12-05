/** Formatos de resposta da API pública (idênticos nas duas arquiteturas). */

export interface Page<T> {
  items: T[];
  page: number;
  size: number;
  total: number;
}

export interface ProductView {
  id: number;
  sku: string;
  name: string;
  description: string;
  priceCents: number;
}

export interface StockView {
  productId: number;
  available: number;
  reserved: number;
}

export type OrderStatus = 'PENDING' | 'PAID' | 'CANCELLED';

export interface OrderItemView {
  productId: number;
  quantity: number;
  unitPriceCents: number;
}

export interface OrderView {
  id: string;
  customerId: string;
  status: OrderStatus;
  totalCents: number;
  rejectionReason: string | null;
  createdAt: string;
  items: OrderItemView[];
}

export interface NotificationView {
  orderId: string;
  event: string;
  createdAt: string;
}
