-- Tienda web: estado "Listo para retirar", franja de retiro y envío por distancia.
-- Requiere 20261004, 20261207, 20261208 y 20261209. Se puede correr más de una vez.

-- 1. Estado 'listo' (pagado y preparado, esperando que lo retiren) --------------
alter table public.tienda_ventas drop constraint if exists tienda_ventas_estado_check;
alter table public.tienda_ventas add constraint tienda_ventas_estado_check
  check (estado in ('pendiente_pago', 'pagado', 'listo', 'en_camino', 'retirado', 'cancelado'));

alter table public.tienda_ventas
  add column if not exists listo_at             timestamptz,
  add column if not exists listo_por            uuid references public.profiles(id) on delete set null,
  add column if not exists retiro_franja        text,
  add column if not exists entrega_distancia_km numeric(8,2);

-- 2. Crear venta: envío por distancia y franja de retiro ------------------------
-- p_venta igual que antes, más (opcionales):
--   entrega.costo_calculado / entrega.distancia_km  (los pone el servidor si envio.modo = 'distancia')
--   retiro_franja: text  ("Mié 10/12 · Tarde (16 a 20)")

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
  v_dist      numeric;
  v_franja    text;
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
    if coalesce(v_cfg->'envio'->>'modo', 'fijo') = 'distancia' then
      -- Lo calcula el servidor de la sucursal (geocodifica la dirección); nunca viene del cliente.
      if jsonb_typeof(v_entrega->'costo_calculado') <> 'number' or (v_entrega->>'costo_calculado')::numeric < 0 then
        return jsonb_build_object('ok', false, 'codigo', 'datos_invalidos',
          'error', 'No pudimos calcular el envío a esa dirección. Revisala o elegí retirarlo.', 'campo', 'entrega.direccion');
      end if;
      v_costo := round((v_entrega->>'costo_calculado')::numeric, 2);
      if jsonb_typeof(v_entrega->'distancia_km') = 'number' then
        v_dist := round((v_entrega->>'distancia_km')::numeric, 2);
      end if;
    elsif jsonb_typeof(v_cfg->'envio'->'costo') = 'number' and (v_cfg->'envio'->>'costo')::numeric >= 0 then
      v_costo := round((v_cfg->'envio'->>'costo')::numeric, 2);
    end if;
  end if;

  -- Franja de retiro (la valida el servidor contra la config) ------------------
  if v_tipo = 'retiro' and jsonb_typeof(p_venta->'retiro_franja') = 'string' then
    v_franja := nullif(btrim(p_venta->>'retiro_franja'), '');
    if v_franja is not null and char_length(v_franja) > 80 then
      return jsonb_build_object('ok', false, 'codigo', 'datos_invalidos',
        'error', 'La franja de retiro llegó mal.', 'campo', 'retiro_franja');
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
  v_r := public.tienda_crear_venta(p_venta - 'entrega' - 'codigo_promo' - 'retiro_franja', p_prefijo, p_token_hash);

  if coalesce(v_r->'ok', 'false'::jsonb) = 'true'::jsonb
     and coalesce(v_r->'repetida', 'false'::jsonb) = 'false'::jsonb then
    v_venta_id := (v_r->>'venta_id')::uuid;

    if v_tipo = 'envio' then
      update public.tienda_ventas
         set entrega_tipo = 'envio', entrega_direccion = v_direccion, entrega_referencias = v_refs,
             costo_envio = v_costo, total = total + v_costo, entrega_distancia_km = v_dist
       where id = v_venta_id;
    elsif v_franja is not null then
      update public.tienda_ventas set retiro_franja = v_franja where id = v_venta_id;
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

revoke all on function public.tienda_crear_venta_v2(jsonb, text, text) from public, anon, authenticated;
grant execute on function public.tienda_crear_venta_v2(jsonb, text, text) to service_role;

notify pgrst, 'reload schema';
