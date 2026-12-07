-- Tienda web: cobro con Mercado Pago (Checkout Pro).
-- Requiere 20261004_tienda_web.sql. Se puede correr más de una vez.
--
-- pago_metodo:      cómo se cobró ('transferencia' la marca el equipo; 'mercadopago' la marca el webhook).
-- mp_preference_id: último link de pago generado (si existe, el ticket concilia con MP).
-- mp_payment_id:    operación de MP que pagó la venta (única: un pago no se aplica dos veces).

alter table public.tienda_ventas
  add column if not exists pago_metodo      text,
  add column if not exists mp_preference_id text,
  add column if not exists mp_payment_id    text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'tienda_ventas_pago_metodo_check') then
    alter table public.tienda_ventas
      add constraint tienda_ventas_pago_metodo_check check (pago_metodo in ('transferencia', 'mercadopago'));
  end if;
end $$;

create unique index if not exists tienda_ventas_mp_payment
  on public.tienda_ventas (mp_payment_id) where mp_payment_id is not null;

-- Las pagadas antes de esto fueron por transferencia.
update public.tienda_ventas
   set pago_metodo = 'transferencia'
 where pago_metodo is null and pagado_at is not null;
