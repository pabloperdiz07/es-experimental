CREATE SCHEMA payments;

CREATE TABLE payments.payments (
  id           uuid        PRIMARY KEY,
  order_id     uuid        NOT NULL UNIQUE,
  amount_cents int         NOT NULL,
  status       varchar(16) NOT NULL,
  reason       varchar(64),
  created_at   timestamptz NOT NULL DEFAULT now()
);
