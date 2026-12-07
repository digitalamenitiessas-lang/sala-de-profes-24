-- ---------------------------------------------------------------------------
-- Tienda web: varios productos (Box, etc.) y promos (va DESPUÉS de
-- 20261004_tienda_web.sql y 20261207_tienda_envios.sql)
-- ---------------------------------------------------------------------------
-- - tienda_productos: foto (imagen_url) y activo (los dados de baja no se
--   muestran en la web, pero las ventas viejas los siguen nombrando).
-- - tienda_promos: promos automáticas o con código (cupón):
--     porcentaje   → valor = % de descuento (1 a 100)
--     monto        → valor = pesos de descuento
--     envio_gratis → descuenta el costo del envío
--     lleva_paga   → llevá `lleva`, pagá `paga` (2x1, 3x2…)
--   De un producto (producto_id) o de todo el pedido (null), con mínimo de
--   unidades, vigencia (desde/hasta) y tope de usos opcional.
-- - tienda_ventas: descuento, promo aplicada y código usado.
-- - tienda_crear_venta_v2(): se le suma la promo. Se aplica UNA por pedido:
--   la que más descuenta entre las automáticas y la del código (si mandó uno).
--   Un código que no existe, venció o no aplica al pedido → error antes de
--   crear la venta. El descuento se calcula acá, nunca en la web.
-- Bucket público 'tienda' para las fotos de los productos.
-- Se puede correr más de una vez sin romper nada.
-- ---------------------------------------------------------------------------

-- 1. Productos ----------------------------------------------------------------

alter table public.tienda_productos
  add column if not exists imagen_url text,
  add column if not exists activo     boolean not null default true;

-- 2. Promos -------------------------------------------------------------------

create table if not exists public.tienda_promos (
  id            uuid          primary key default gen_random_uuid(),
  nombre        text          not null check (char_length(nombre) between 2 and 80),
  descripcion   text          check (descripcion is null or char_length(descripcion) <= 300),
  tipo          text          not null check (tipo in ('porcentaje', 'monto', 'envio_gratis', 'lleva_paga')),
  valor         numeric(12,2) not null default 0 check (valor >= 0),
  lleva         int           check (lleva is null or lleva between 2 and 20),
  paga          int           check (paga is null or paga between 1 and 19),
  producto_id   uuid          references public.tienda_productos(id) on delete cascade,
  codigo        text          unique check (codigo is null or codigo ~ '^[A-Z0-9-]{3,30}$'),
  min_unidades  int           not null default 1 check (min_unidades between 1 and 50),
  desde         timestamptz,
  hasta         timestamptz,
  activa        boolean       not null default true,
  usos_max      int           check (usos_max is null or usos_max >= 1),
  usos          int           not null default 0,
  created_by    uuid          references public.profiles(id) on delete set null,
  created_at    timestamptz   not null default now(),
  updated_at    timestamptz   not null default now(),
  constraint tienda_promos_porcentaje check (tipo <> 'porcentaje' or (valor > 0 and valor <= 100)),
  constraint tienda_promos_monto check (tipo <> 'monto' or valor > 0),
  constraint tienda_promos_lleva_paga check (tipo <> 'lleva_paga' or (lleva is not null and paga is not null and paga < lleva))
);

drop trigger if exists trg_tienda_promos_updated_at on public.tienda_promos;
create trigger trg_tienda_promos_updated_at before update on public.tienda_promos
  for each row execute function public.set_updated_at();

alter table public.tienda_promos enable row level security;
drop policy if exists tienda_promos_select on public.tienda_promos;
create policy tienda_promos_select on public.tienda_promos for select to authenticated
  using (exists (select 1 from public.profiles p
                 where p.id = auth.uid() and p.is_active and p.role in ('socio', 'encargado', 'barista')));
revoke all on table public.tienda_promos from anon, authenticated;
grant select on table public.tienda_promos to authenticated;
grant all on table public.tienda_promos to service_role;

-- 3. Ventas ---------------------------------------------------------------------

alter table public.tienda_ventas
  add column if not exists descuento    numeric(12,2) not null default 0,
  add column if not exists promo_id     uuid references public.tienda_promos(id) on delete set null,
  add column if not exists promo_nombre text,
  add column if not exists codigo_promo text;

grant select (descuento, promo_id, promo_nombre, codigo_promo) on table public.tienda_ventas to authenticated;

-- 4. Fotos de productos (bucket público) ---------------------------------------

insert into storage.buckets (id, name, public)
values ('tienda', 'tienda', true)
on conflict (id) do update set public = true;

-- 5. Descuento de una promo sobre unas líneas -------------------------------------
-- p_lineas = [{producto_id, cantidad, precio_unitario}], p_costo_envio = lo del envío.

create or replace function public.tienda_descuento_promo(p_promo public.tienda_promos, p_lineas jsonb, p_costo_envio numeric)
returns numeric
language plpgsql
immutable
set search_path = public
as $$
declare
  v_unidades int := 0;
  v_subtotal numeric := 0;
  v_min      numeric;
  v_l        jsonb;
begin
  for v_l in select e from jsonb_array_elements(coalesce(p_lineas, '[]'::jsonb)) e loop
    if p_promo.producto_id is null or (v_l->>'producto_id')::uuid = p_promo.producto_id then
      v_unidades := v_unidades + (v_l->>'cantidad')::int;
      v_subtotal := v_subtotal + (v_l->>'cantidad')::int * (v_l->>'precio_unitario')::numeric;
      v_min := least(coalesce(v_min, (v_l->>'precio_unitario')::numeric), (v_l->>'precio_unitario')::numeric);
    end if;
  end loop;

  if v_unidades = 0 or v_unidades < p_promo.min_unidades then
    return 0;
  end if;

  return round(case p_promo.tipo
    when 'porcentaje'   then v_subtotal * p_promo.valor / 100
    when 'monto'        then least(p_promo.valor, v_subtotal)
    when 'envio_gratis' then coalesce(p_costo_envio, 0)
    when 'lleva_paga'   then (v_unidades / p_promo.lleva) * (p_promo.lleva - p_promo.paga) * coalesce(v_min, 0)
    else 0 end, 2);
end;
$$;

-- 6. Crear venta con entrega y promo ------------------------------------------------
-- p_venta igual que tienda_crear_venta, más (opcionales):
--   entrega: {tipo: 'retiro'|'envio', direccion, referencias}
--   codigo_promo: text

create or replace function public.tienda_crear_venta_v2(p_venta jsonb, p_prefijo text, p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_entrega   jsonb;
  v_tipo      text := 'retiro';
  v_direccion text;
  v_refs      text;
  v_cfg       jsonb;
  v_costo     numeric(12,2) := 0;
  v_codigo    text;
  v_lineas    jsonb := '[]';
  v_item      jsonb;
  v_precio    numeric;
  v_promo     public.tienda_promos%rowtype;
  v_mejor     public.tienda_promos%rowtype;
  v_hay_mejor boolean := false;
  v_desc      numeric;
  v_desc_max  numeric := 0;
  v_desc_cod  numeric;
  v_r         jsonb;
  v_venta_id  uuid;
begin
  -- Entrega -----------------------------------------------------------------
  v_entrega := p_venta->'entrega';
  if v_entrega is not null and jsonb_typeof(v_entrega) <> 'null' then
    if jsonb_typeof(v_entrega) <> 'object' then
      return jsonb_build_object('ok', false, 'codigo', 'datos_invalidos',
        'error', 'Los datos de la entrega llegaron mal armados.', 'campo', 'entrega');
    end if;
    v_tipo := coalesce(v_entrega->>'tipo', 'retiro');
    if v_tipo not in ('retiro', 'envio') then
      return jsonb_build_object('ok', false, 'codigo', 'datos_invalidos',
        'error', 'Elegí si lo retirás o te lo mandamos.', 'campo', 'entrega.tipo');
    end if;
  end if;

  select value into v_cfg from public.app_settings where key = 'tienda';

  if v_tipo = 'envio' then
    if coalesce(v_cfg->'envio'->'habilitado', 'false'::jsonb) <> 'true'::jsonb then
      return jsonb_build_object('ok', false, 'codigo', 'datos_invalidos',
        'error', 'Por ahora esta sucursal no hace envíos: elegí retirarlo en el local.', 'campo', 'entrega.tipo');
    end if;
    if jsonb_typeof(v_entrega->'direccion') = 'string' then
      v_direccion := btrim(regexp_replace(v_entrega->>'direccion', '\s+', ' ', 'g'));
    end if;
    if v_direccion is null or char_length(v_direccion) < 5 or char_length(v_direccion) > 200 then
      return jsonb_build_object('ok', false, 'codigo', 'datos_invalidos',
        'error', 'Escribí la dirección de entrega: calle, número y barrio.', 'campo', 'entrega.direccion');
    end if;
    if jsonb_typeof(v_entrega->'referencias') = 'string' then
      v_refs := nullif(btrim(v_entrega->>'referencias'), '');
    end if;
    if v_refs is not null and char_length(v_refs) > 200 then
      return jsonb_build_object('ok', false, 'codigo', 'datos_invalidos',
        'error', 'Las referencias pueden tener hasta 200 caracteres.', 'campo', 'entrega.referencias');
    end if;
    if jsonb_typeof(v_cfg->'envio'->'costo') = 'number' and (v_cfg->'envio'->>'costo')::numeric >= 0 then
      v_costo := round((v_cfg->'envio'->>'costo')::numeric, 2);
    end if;
  end if;

  -- Líneas con el precio de esta base (para calcular la promo antes de crear) --
  if jsonb_typeof(p_venta->'items') = 'array' then
    for v_item in select e from jsonb_array_elements(p_venta->'items') e loop
      if jsonb_typeof(v_item->'producto_id') = 'string'
         and (v_item->>'producto_id') ~ '^[0-9a-fA-F-]{36}$'
         and jsonb_typeof(v_item->'cantidad') = 'number' then
        select precio into v_precio from public.tienda_productos where id = (v_item->>'producto_id')::uuid;
        if found then
          v_lineas := v_lineas || jsonb_build_array(jsonb_build_object(
            'producto_id', v_item->>'producto_id',
            'cantidad', greatest(0, least(20, trunc((v_item->>'cantidad')::numeric)))::int,
            'precio_unitario', v_precio));
        end if;
      end if;
    end loop;
  end if;

  -- Promo -------------------------------------------------------------------
  if jsonb_typeof(p_venta->'codigo_promo') = 'string' then
    v_codigo := nullif(upper(btrim(p_venta->>'codigo_promo')), '');
  end if;

  if v_codigo is not null then
    select * into v_promo from public.tienda_promos
     where codigo = v_codigo and activa
       and (desde is null or desde <= now()) and (hasta is null or hasta > now())
       and (usos_max is null or usos < usos_max);
    if not found then
      return jsonb_build_object('ok', false, 'codigo', 'datos_invalidos',
        'error', 'Ese código de descuento no existe o ya venció.', 'campo', 'codigo_promo');
    end if;
    v_desc_cod := public.tienda_descuento_promo(v_promo, v_lineas, v_costo);
    if v_desc_cod <= 0 then
      return jsonb_build_object('ok', false, 'codigo', 'datos_invalidos',
        'error', format('El código %s no aplica a este pedido%s.', v_codigo,
          case when v_promo.min_unidades > 1 then format(' (pide al menos %s unidades)', v_promo.min_unidades) else '' end),
        'campo', 'codigo_promo');
    end if;
    v_mejor := v_promo; v_hay_mejor := true; v_desc_max := v_desc_cod;
  end if;

  for v_promo in
    select * from public.tienda_promos
     where codigo is null and activa
       and (desde is null or desde <= now()) and (hasta is null or hasta > now())
       and (usos_max is null or usos < usos_max)
  loop
    v_desc := public.tienda_descuento_promo(v_promo, v_lineas, v_costo);
    if v_desc > v_desc_max then
      v_mejor := v_promo; v_hay_mejor := true; v_desc_max := v_desc;
    end if;
  end loop;

  -- Venta ---------------------------------------------------------------------
  v_r := public.tienda_crear_venta(p_venta - 'entrega' - 'codigo_promo', p_prefijo, p_token_hash);

  if coalesce(v_r->'ok', 'false'::jsonb) = 'true'::jsonb
     and coalesce(v_r->'repetida', 'false'::jsonb) = 'false'::jsonb then
    v_venta_id := (v_r->>'venta_id')::uuid;

    if v_tipo = 'envio' then
      update public.tienda_ventas
         set entrega_tipo = 'envio', entrega_direccion = v_direccion, entrega_referencias = v_refs,
             costo_envio = v_costo, total = total + v_costo
       where id = v_venta_id;
    end if;

    if v_hay_mejor and v_desc_max > 0 then
      update public.tienda_ventas
         set descuento = least(v_desc_max, total), total = total - least(v_desc_max, total),
             promo_id = v_mejor.id, promo_nombre = v_mejor.nombre, codigo_promo = v_mejor.codigo
       where id = v_venta_id;
      update public.tienda_promos set usos = usos + 1 where id = v_mejor.id;
    end if;
  end if;

  return v_r;
end;
$$;

revoke all on function public.tienda_descuento_promo(public.tienda_promos, jsonb, numeric) from public, anon, authenticated;
grant execute on function public.tienda_descuento_promo(public.tienda_promos, jsonb, numeric) to service_role;
revoke all on function public.tienda_crear_venta_v2(jsonb, text, text) from public, anon, authenticated;
grant execute on function public.tienda_crear_venta_v2(jsonb, text, text) to service_role;

comment on table public.tienda_promos is 'Tienda web: promos automáticas o con código. Escribe solo el servidor.';

notify pgrst, 'reload schema';
