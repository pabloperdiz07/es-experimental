CREATE SCHEMA inventory;

-- product_id não tem FK para catalog: módulos não compartilham tabelas (fronteira de dados).
CREATE TABLE inventory.stock_items (
  product_id int         PRIMARY KEY,
  available  int         NOT NULL CHECK (available >= 0),
  reserved   int         NOT NULL CHECK (reserved >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE inventory.reservations (
  order_id   uuid        NOT NULL,
  product_id int         NOT NULL REFERENCES inventory.stock_items (product_id),
  quantity   int         NOT NULL CHECK (quantity > 0),
  status     varchar(16) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (order_id, product_id)
);
