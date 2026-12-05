-- 1000 produtos determinísticos; preços entre R$ 5,00 e R$ 499,99.
INSERT INTO catalog.products (id, sku, name, description, price_cents)
SELECT g,
       'SKU-' || lpad(g::text, 5, '0'),
       'Produto ' || g,
       'Descrição do produto ' || g || '. ' || repeat('Lorem ipsum dolor sit amet, consectetur adipiscing elit. ', 4),
       500 + ((g * 7919) % 49500)
FROM generate_series(1, 1000) AS g;
