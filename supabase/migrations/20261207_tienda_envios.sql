-- ---------------------------------------------------------------------------
-- Tienda web: envíos a domicilio (va DESPUÉS de 20261004_tienda_web.sql)
-- ---------------------------------------------------------------------------
-- Además de retirar en el local, el cliente puede pedir que se lo manden. El
-- equipo pide el envío (Uber Envíos u otro), pega el link de seguimiento y la
-- venta pasa a 'en_camino'; cuando llega, 'retirado' (= entregado).
--
-- - tienda_ventas: tipo de entrega, dirección, referencias, costo del envío,
--   link de seguimiento y quién/cuándo lo despachó. Estado nuevo 'en_camino'.
-- - app_settings 'tienda'.envio: {habilitado, costo, zona, indicaciones}.
--   Arranca APAGADO.
-- - tienda_crear_venta_v2(): valida la entrega, llama a tienda_crear_venta()
--   (que no cambia) y, si es envío, guarda los datos y suma el costo al total.
--   Todo en la misma transacción. El costo sale de esta base, nunca de la web.
-- Se puede correr más de una vez sin romper nada. El código anda antes y
-- después: sin esta migración, la web simplemente no ofrece envío.
-- ---------------------------------------------------------------------------

-- 1. Columnas ----------------------------------------------------------------

alter table public.tienda_ventas
  add column if not exists entrega_tipo        text          not null default 'retiro',
  add column if not exists entrega_direccion   text,
  add column if not exists entrega_referencias text,
  add column if not exists costo_envio         numeric(12,2) not null default 0,
  add column if not exists seguimiento_url     text,
  add column if not exists enviado_at          timestamptz,
  add column if not exists enviado_por         uuid references public.profiles(id) on delete set null;

alter table public.tienda_ventas drop constraint if exists tienda_ventas_entrega_tipo_check;
alter table public.tienda_ventas add constraint tienda_ventas_entrega_tipo_check
  check (entrega_tipo in ('retiro', 'envio'));

alter table public.tienda_ventas drop constraint if exists tienda_ventas_costo_envio_check;
alter table public.tienda_ventas add constraint tienda_ventas_costo_envio_check check (costo_envio >= 0);

-- estado: se suma 'en_camino'
alter table public.tienda_ventas drop constraint if exists tienda_ventas_estado_check;
alter table public.tienda_ventas add constraint tienda_ventas_estado_check
  check (estado in ('pendiente_pago', 'pagado', 'en_camino', 'retirado', 'cancelado'));

-- el equipo las lee como al resto de las columnas (nunca token_hash ni idempotency_key)
grant select (entrega_tipo, entrega_direccion, entrega_referencias, costo_envio, seguimiento_url,
              enviado_at, enviado_por)
  on table public.tienda_ventas to authenticated;

-- 2. Configuración (apagado) -----------------------------------------------------

update public.app_settings
   set value = value || '{"envio": {"habilitado": false, "costo": 0, "zona": null, "indicaciones": null}}'::jsonb
 where key = 'tienda'
   and not (value ? 'envio');

-- 3. Crear venta con entrega ------------------------------------------------------
-- p_venta igual que tienda_crear_venta, más (opcional):
--   entrega: {tipo: 'retiro'|'envio', direccion: text, referencias: text|null}
-- Sin 'entrega' o con tipo 'retiro' es exactamente tienda_crear_venta().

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
  v_costo     numeric(12,2);
  v_r         jsonb;
begin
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

  if v_tipo = 'envio' then
    select value into v_cfg from public.app_settings where key = 'tienda';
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
    else
      v_costo := 0;
    end if;
  end if;

  v_r := public.tienda_crear_venta(p_venta - 'entrega', p_prefijo, p_token_hash);

  if v_tipo = 'envio' and coalesce(v_r->'ok', 'false'::jsonb) = 'true'::jsonb
     and coalesce(v_r->'repetida', 'false'::jsonb) = 'false'::jsonb then
    update public.tienda_ventas
       set entrega_tipo        = 'envio',
           entrega_direccion   = v_direccion,
           entrega_referencias = v_refs,
           costo_envio         = v_costo,
           total               = total + v_costo
     where id = (v_r->>'venta_id')::uuid;
  end if;

  return v_r;
end;
$$;

revoke all on function public.tienda_crear_venta_v2(jsonb, text, text) from public, anon, authenticated;
grant execute on function public.tienda_crear_venta_v2(jsonb, text, text) to service_role;

comment on function public.tienda_crear_venta_v2(jsonb, text, text) is
  'Tienda web: tienda_crear_venta() + entrega (retiro o envío, con costo de envío de app_settings). Solo service_role.';

notify pgrst, 'reload schema';
