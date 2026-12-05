CREATE SCHEMA catalog;

CREATE TABLE catalog.products (
  id          int          PRIMARY KEY,
  sku         varchar(32)  NOT NULL UNIQUE,
  name        varchar(200) NOT NULL,
  description text         NOT NULL,
  price_cents int          NOT NULL CHECK (price_cents > 0)
);
