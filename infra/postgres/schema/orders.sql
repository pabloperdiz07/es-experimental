CREATE SCHEMA orders;

CREATE TABLE orders.orders (
  id               uuid        PRIMARY KEY,
  customer_id      varchar(64) NOT NULL,
  status           varchar(16) NOT NULL,
  total_cents      int         NOT NULL,
  rejection_reason varchar(64),
  created_at       timestamptz NOT NULL DEFAULT now(),
  paid_at          timestamptz,
  cancelled_at     timestamptz
);

CREATE TABLE orders.order_items (
  order_id         uuid NOT NULL REFERENCES orders.orders (id),
  product_id       int  NOT NULL,
  quantity         int  NOT NULL CHECK (quantity > 0),
  unit_price_cents int  NOT NULL,
  PRIMARY KEY (order_id, product_id)
);
