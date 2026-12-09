-- Tienda web: precio y stock desde Fudo.
-- Requiere 20261211_tienda_descuento_transferencia.sql. Se puede correr más de una vez.
--
-- tienda_productos.fudo_product_id: producto de Fudo del que salen precio y stock
--   (null = precio y disponibilidad a mano, como antes).
-- tienda_ventas.stock_descontado_at: cuándo se descontó en Fudo (al cobrarse).
-- tienda_ventas.stock_devuelto_at:   cuándo se devolvió (venta cobrada que se canceló).

alter table public.tienda_productos
  add column if not exists fudo_product_id text;

alter table public.tienda_ventas
  add column if not exists stock_descontado_at timestamptz,
  add column if not exists stock_devuelto_at   timestamptz;
