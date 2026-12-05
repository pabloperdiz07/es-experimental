-- Produtos 1..999: estoque alto, que não acaba durante a carga (o k6 só usa estes).
-- Produto 1000: estoque escasso (10), usado nos testes e2e de estoque insuficiente e de concorrência.
INSERT INTO inventory.stock_items (product_id, available, reserved)
SELECT g, CASE WHEN g = 1000 THEN 10 ELSE 1000000 END, 0
FROM generate_series(1, 1000) AS g;
