-- =====================================================================
-- Caja para sodas: base de datos para Supabase (versión que funciona sin internet)
-- Copie todo este archivo en Supabase > SQL Editor > New query > Run.
-- Es para un proyecto nuevo y vacío.
--
-- Cómo funciona sin red: cada aparato guarda sus operaciones (abrir caja, ventas,
-- anulaciones, gastos, cierres, ajustes) y las envía después con la función
-- sincronizar(). Cada operación lleva un id único, así que reenviarla no la duplica.
-- =====================================================================

-- ---------- Tablas ----------

create table public.negocios (
  id uuid primary key default gen_random_uuid(),
  nombre text not null check (length(trim(nombre)) > 0),
  iva boolean not null default true, -- false: Régimen Simplificado, no se muestra el IVA
  creado timestamptz not null default now()
);

create table public.miembros (
  negocio_id uuid not null references public.negocios(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  rol text not null check (rol in ('dueno', 'cajero')),
  email text,
  creado timestamptz not null default now(),
  primary key (negocio_id, user_id)
);
create index on public.miembros(user_id);

create table public.productos (
  id bigint generated always as identity primary key,
  negocio_id uuid not null references public.negocios(id) on delete cascade,
  nombre text not null check (length(trim(nombre)) > 0),
  categoria text not null default 'Platos',
  precio numeric(12,2) not null check (precio >= 0),
  existencia integer not null default 0 check (existencia >= 0),
  minimo integer not null default 0 check (minimo >= 0),
  activo boolean not null default true,
  creado timestamptz not null default now()
);
create index on public.productos(negocio_id);

-- Un turno es una caja abierta en un aparato, desde la apertura hasta el cierre.
-- Los ids los genera el aparato para poder trabajar sin red.
create table public.turnos (
  id uuid primary key,
  negocio_id uuid not null references public.negocios(id) on delete cascade,
  caja text not null default 'Caja',
  apertura numeric(12,2) not null default 0 check (apertura >= 0),
  abierto timestamptz not null default now(),
  abierto_por uuid references auth.users(id),
  cerrado timestamptz,
  cerrado_por uuid references auth.users(id),
  esperado numeric(12,2),
  contado numeric(12,2),
  total_ventas numeric(12,2),
  num_ventas integer
);
create index on public.turnos(negocio_id, cerrado);

create table public.ventas (
  id uuid primary key,
  negocio_id uuid not null references public.negocios(id) on delete cascade,
  turno_id uuid not null references public.turnos(id),
  tiquete text not null,
  creado timestamptz not null default now(),
  recibido timestamptz not null default now(),
  usuario uuid references auth.users(id),
  mesa text,
  metodo text not null check (metodo in ('Efectivo', 'SINPE Móvil', 'Tarjeta')),
  total numeric(12,2) not null default 0,
  pagado numeric(12,2) not null default 0,
  anulada boolean not null default false,
  anulada_por uuid references auth.users(id),
  anulada_en timestamptz
);
create index on public.ventas(turno_id);
create index on public.ventas(negocio_id, creado);

create table public.venta_items (
  id bigint generated always as identity primary key,
  venta_id uuid not null references public.ventas(id) on delete cascade,
  negocio_id uuid not null references public.negocios(id) on delete cascade,
  producto_id bigint references public.productos(id),
  nombre text not null,
  cantidad integer not null check (cantidad > 0),
  precio numeric(12,2) not null check (precio >= 0)
);
create index on public.venta_items(venta_id);

create table public.gastos (
  id uuid primary key,
  negocio_id uuid not null references public.negocios(id) on delete cascade,
  turno_id uuid not null references public.turnos(id),
  detalle text not null check (length(trim(detalle)) > 0),
  monto numeric(12,2) not null check (monto > 0),
  creado timestamptz not null default now(),
  usuario uuid references auth.users(id)
);
create index on public.gastos(turno_id);

-- Registro de operaciones ya recibidas: evita aplicar dos veces la misma.
create table public.ops_aplicadas (
  id uuid primary key,
  negocio_id uuid not null references public.negocios(id) on delete cascade,
  usuario uuid references auth.users(id),
  tipo text not null,
  error text,
  aplicada timestamptz not null default now()
);

-- ---------- Funciones de permiso ----------

create function public.es_miembro(n uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from miembros where negocio_id = n and user_id = auth.uid());
$$;

create function public.es_dueno(n uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from miembros where negocio_id = n and user_id = auth.uid() and rol = 'dueno');
$$;

-- ---------- Seguridad por fila: cada negocio solo ve lo suyo ----------

alter table public.negocios      enable row level security;
alter table public.miembros      enable row level security;
alter table public.productos     enable row level security;
alter table public.turnos        enable row level security;
alter table public.ventas        enable row level security;
alter table public.venta_items   enable row level security;
alter table public.gastos        enable row level security;
alter table public.ops_aplicadas enable row level security;

create policy negocios_ver on public.negocios for select to authenticated using (es_miembro(id));
create policy negocios_editar on public.negocios for update to authenticated using (es_dueno(id)) with check (es_dueno(id));
create policy miembros_ver on public.miembros for select to authenticated using (es_miembro(negocio_id));
create policy miembros_quitar on public.miembros for delete to authenticated using (es_dueno(negocio_id) and user_id <> auth.uid());
create policy productos_ver on public.productos for select to authenticated using (es_miembro(negocio_id));
create policy productos_crear on public.productos for insert to authenticated with check (es_dueno(negocio_id));
create policy productos_editar on public.productos for update to authenticated using (es_dueno(negocio_id)) with check (es_dueno(negocio_id));
create policy turnos_ver on public.turnos for select to authenticated using (es_miembro(negocio_id));
create policy ventas_ver on public.ventas for select to authenticated using (es_miembro(negocio_id));
create policy items_ver on public.venta_items for select to authenticated using (es_miembro(negocio_id));
create policy gastos_ver on public.gastos for select to authenticated using (es_miembro(negocio_id));

-- Turnos, ventas y gastos solo cambian con sincronizar(), que revisa permisos.

-- ---------- Alta de negocio y cajeros (requieren internet) ----------

create function public.crear_negocio(p_nombre text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'Debe iniciar sesión'; end if;
  insert into negocios(nombre) values (trim(p_nombre)) returning id into v_id;
  insert into miembros(negocio_id, user_id, rol, email) values (v_id, auth.uid(), 'dueno', auth.jwt() ->> 'email');
  return v_id;
end $$;

create function public.agregar_cajero(p_negocio uuid, p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare v_user uuid;
begin
  if not es_dueno(p_negocio) then raise exception 'Solo el dueño puede agregar cajeros'; end if;
  select id into v_user from auth.users where lower(email) = lower(trim(p_email));
  if v_user is null then
    raise exception 'No hay una cuenta con ese correo. La persona debe registrarse primero en la app.';
  end if;
  insert into miembros(negocio_id, user_id, rol, email)
    values (p_negocio, v_user, 'cajero', lower(trim(p_email)))
    on conflict (negocio_id, user_id) do nothing;
end $$;

-- ---------- Aplicar una operación hecha en un aparato ----------

create function public.aplicar_op(p_neg uuid, p_tipo text, d jsonb, p_dueno boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  t record; v record; it jsonb; v_total numeric(12,2) := 0;
  v_pid bigint; v_q integer; v_precio numeric(12,2); v_nombre text;
  v_ef numeric; v_tot numeric; v_n integer; v_g numeric;
begin
  case p_tipo

  when 'abrir_turno' then
    insert into turnos(id, negocio_id, caja, apertura, abierto, abierto_por)
      values ((d->>'id')::uuid, p_neg, coalesce(d->>'caja', 'Caja'),
              greatest(coalesce((d->>'apertura')::numeric, 0), 0),
              coalesce((d->>'abierto')::timestamptz, now()), auth.uid())
      on conflict (id) do nothing;

  when 'venta' then
    if exists (select 1 from ventas where id = (d->>'id')::uuid) then return; end if;
    select * into t from turnos where id = (d->>'turno_id')::uuid and negocio_id = p_neg;
    if not found then raise exception 'La caja de esta venta no existe'; end if;
    if (d->>'metodo') not in ('Efectivo', 'SINPE Móvil', 'Tarjeta') then raise exception 'Método de pago no válido'; end if;
    insert into ventas(id, negocio_id, turno_id, tiquete, creado, usuario, mesa, metodo)
      values ((d->>'id')::uuid, p_neg, t.id, d->>'tiquete', coalesce((d->>'creado')::timestamptz, now()),
              auth.uid(), d->>'mesa', d->>'metodo');
    for it in select * from jsonb_array_elements(d->'items') loop
      v_pid := (it->>'producto_id')::bigint; v_q := (it->>'cantidad')::integer; v_precio := (it->>'precio')::numeric;
      if v_q is null or v_q <= 0 or v_precio is null or v_precio < 0 then raise exception 'Línea de venta no válida'; end if;
      select nombre into v_nombre from productos where id = v_pid and negocio_id = p_neg;
      if not found then raise exception 'Producto no encontrado'; end if;
      -- La venta ya ocurrió: se registra aunque el inventario en la nube diga que no había.
      update productos set existencia = greatest(0, existencia - v_q) where id = v_pid;
      insert into venta_items(venta_id, negocio_id, producto_id, nombre, cantidad, precio)
        values ((d->>'id')::uuid, p_neg, v_pid, coalesce(it->>'nombre', v_nombre), v_q, v_precio);
      v_total := v_total + v_q * v_precio;
    end loop;
    if v_total = 0 and jsonb_array_length(coalesce(d->'items', '[]'::jsonb)) = 0 then raise exception 'La venta no tiene productos'; end if;
    update ventas set total = v_total, pagado = greatest(coalesce((d->>'pagado')::numeric, v_total), v_total)
      where id = (d->>'id')::uuid;

  when 'anular' then
    select ve.*, tu.cerrado as turno_cerrado into v
      from ventas ve join turnos tu on tu.id = ve.turno_id
      where ve.id = (d->>'id')::uuid and ve.negocio_id = p_neg for update of ve;
    if not found then raise exception 'Venta no encontrada'; end if;
    if v.anulada then return; end if;
    if v.turno_cerrado is not null and v.turno_cerrado < coalesce((d->>'ts')::timestamptz, now()) and not p_dueno then
      raise exception 'Solo el dueño puede anular ventas de una caja ya cerrada';
    end if;
    update productos pr set existencia = pr.existencia + i.cantidad
      from venta_items i where i.venta_id = v.id and pr.id = i.producto_id;
    update ventas set anulada = true, anulada_por = auth.uid(), anulada_en = coalesce((d->>'ts')::timestamptz, now())
      where id = v.id;
    -- Si la caja ya estaba cerrada, se rehacen sus totales.
    if v.turno_cerrado is not null then
      update turnos tu set
        total_ventas = (select coalesce(sum(total), 0) from ventas where turno_id = tu.id and not anulada),
        num_ventas = (select count(*) from ventas where turno_id = tu.id and not anulada),
        esperado = tu.apertura
          + (select coalesce(sum(total), 0) from ventas where turno_id = tu.id and not anulada and metodo = 'Efectivo')
          - (select coalesce(sum(monto), 0) from gastos where turno_id = tu.id)
        where tu.id = v.turno_id;
    end if;

  when 'gasto' then
    select * into t from turnos where id = (d->>'turno_id')::uuid and negocio_id = p_neg;
    if not found then raise exception 'La caja de este gasto no existe'; end if;
    insert into gastos(id, negocio_id, turno_id, detalle, monto, creado, usuario)
      values ((d->>'id')::uuid, p_neg, t.id, d->>'detalle', (d->>'monto')::numeric,
              coalesce((d->>'creado')::timestamptz, now()), auth.uid())
      on conflict (id) do nothing;

  when 'borrar_gasto' then
    delete from gastos g using turnos tu
      where g.id = (d->>'id')::uuid and g.negocio_id = p_neg and tu.id = g.turno_id and tu.cerrado is null;

  when 'cerrar_turno' then
    select * into t from turnos where id = (d->>'id')::uuid and negocio_id = p_neg for update;
    if not found then raise exception 'Caja no encontrada'; end if;
    if t.cerrado is not null then return; end if;
    select coalesce(sum(total) filter (where metodo = 'Efectivo'), 0), coalesce(sum(total), 0), count(*)
      into v_ef, v_tot, v_n from ventas where turno_id = t.id and not anulada;
    select coalesce(sum(monto), 0) into v_g from gastos where turno_id = t.id;
    update turnos set cerrado = coalesce((d->>'cerrado')::timestamptz, now()), cerrado_por = auth.uid(),
      esperado = t.apertura + v_ef - v_g, contado = (d->>'contado')::numeric,
      total_ventas = v_tot, num_ventas = v_n
      where id = t.id;

  when 'ajustar' then
    if not p_dueno then raise exception 'Solo el dueño puede ajustar existencias'; end if;
    update productos set existencia = greatest(0, existencia + (d->>'delta')::integer)
      where id = (d->>'producto_id')::bigint and negocio_id = p_neg;
    if not found then raise exception 'Producto no encontrado'; end if;

  else
    raise exception 'Operación desconocida: %', p_tipo;
  end case;
end $$;

-- Recibe las operaciones pendientes de un aparato, en orden.
-- Devuelve por cada una si se aplicó o el motivo del rechazo.
-- p_ops: [{"id": "<uuid>", "tipo": "venta", "datos": {...}}, ...]
create function public.sincronizar(p_negocio uuid, p_ops jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare op jsonb; v_id uuid; v_err text; v_dueno boolean; v_prev record; v_res jsonb := '[]'::jsonb;
begin
  if not es_miembro(p_negocio) then raise exception 'Sin permiso para este negocio'; end if;
  v_dueno := es_dueno(p_negocio);
  for op in select * from jsonb_array_elements(coalesce(p_ops, '[]'::jsonb)) loop
    v_id := (op->>'id')::uuid;
    select * into v_prev from ops_aplicadas where id = v_id;
    if found then
      v_res := v_res || jsonb_build_object('id', v_id, 'ok', v_prev.error is null, 'error', v_prev.error);
      continue;
    end if;
    v_err := null;
    begin
      perform aplicar_op(p_negocio, op->>'tipo', op->'datos', v_dueno);
    exception when others then
      v_err := sqlerrm;
    end;
    insert into ops_aplicadas(id, negocio_id, usuario, tipo, error)
      values (v_id, p_negocio, auth.uid(), op->>'tipo', v_err) on conflict (id) do nothing;
    v_res := v_res || jsonb_build_object('id', v_id, 'ok', v_err is null, 'error', v_err);
  end loop;
  return v_res;
end $$;

-- ---------- Permisos ----------

revoke all on public.negocios, public.miembros, public.productos, public.turnos,
  public.ventas, public.venta_items, public.gastos, public.ops_aplicadas from anon, authenticated;
grant select on public.negocios, public.miembros, public.productos, public.turnos,
  public.ventas, public.venta_items, public.gastos to authenticated;
grant update (nombre, iva) on public.negocios to authenticated;
grant delete on public.miembros to authenticated;
grant insert, update on public.productos to authenticated;

revoke execute on function public.es_miembro(uuid), public.es_dueno(uuid), public.crear_negocio(text),
  public.agregar_cajero(uuid, text), public.aplicar_op(uuid, text, jsonb, boolean),
  public.sincronizar(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.es_miembro(uuid), public.es_dueno(uuid), public.crear_negocio(text),
  public.agregar_cajero(uuid, text), public.sincronizar(uuid, jsonb) to authenticated;
