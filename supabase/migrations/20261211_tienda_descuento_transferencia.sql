-- Tienda web: descuento por pagar con transferencia.
-- Requiere 20261209_tienda_mercadopago.sql. Se puede correr más de una vez.
--
-- El pedido se crea con el descuento ya restado del total (la transferencia es
-- el medio por defecto). Si el cliente paga con Mercado Pago, MP cobra el
-- precio de lista (total + descuento_transferencia) y, al aplicarse el pago,
-- el total vuelve al de lista y el descuento queda en 0.
--
-- descuento_transferencia:     pesos descontados (sobre los productos, no el envío).
-- descuento_transferencia_pct: porcentaje que regía al crear el pedido.

alter table public.tienda_ventas
  add column if not exists descuento_transferencia     numeric(12,2) not null default 0,
  add column if not exists descuento_transferencia_pct smallint      not null default 0;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'tienda_ventas_desc_transf_check') then
    alter table public.tienda_ventas
      add constraint tienda_ventas_desc_transf_check
      check (descuento_transferencia >= 0 and descuento_transferencia_pct between 0 and 50);
  end if;
end $$;

grant select (descuento_transferencia, descuento_transferencia_pct) on public.tienda_ventas to authenticated;
