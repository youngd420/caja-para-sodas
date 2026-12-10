-- =====================================================================
-- Caja para sodas: base de datos para Supabase
-- Copie todo este archivo en Supabase > SQL Editor > New query > Run.
-- Se puede ejecutar una sola vez en un proyecto nuevo.
-- =====================================================================

-- ---------- Tablas ----------

create table public.negocios (
  id uuid primary key default gen_random_uuid(),
  nombre text not null check (length(trim(nombre)) > 0),
  ultimo_tiquete integer not null default 0,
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

-- Un turno es una caja abierta: desde la apertura hasta el cierre.
create table public.turnos (
  id bigint generated always as identity primary key,
  negocio_id uuid not null references public.negocios(id) on delete cascade,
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
-- Solo puede haber una caja abierta por negocio.
create unique index turnos_uno_abierto on public.turnos(negocio_id) where cerrado is null;

create table public.ventas (
  id bigint generated always as identity primary key,
  negocio_id uuid not null references public.negocios(id) on delete cascade,
  turno_id bigint not null references public.turnos(id),
  numero integer not null,
  creado timestamptz not null default now(),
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
  venta_id bigint not null references public.ventas(id) on delete cascade,
  negocio_id uuid not null references public.negocios(id) on delete cascade,
  producto_id bigint references public.productos(id),
  nombre text not null,
  cantidad integer not null check (cantidad > 0),
  precio numeric(12,2) not null
);
create index on public.venta_items(venta_id);

create table public.gastos (
  id bigint generated always as identity primary key,
  negocio_id uuid not null references public.negocios(id) on delete cascade,
  turno_id bigint not null references public.turnos(id),
  detalle text not null check (length(trim(detalle)) > 0),
  monto numeric(12,2) not null check (monto > 0),
  creado timestamptz not null default now(),
  usuario uuid references auth.users(id) default auth.uid()
);
create index on public.gastos(turno_id);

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

alter table public.negocios    enable row level security;
alter table public.miembros    enable row level security;
alter table public.productos   enable row level security;
alter table public.turnos      enable row level security;
alter table public.ventas      enable row level security;
alter table public.venta_items enable row level security;
alter table public.gastos      enable row level security;

create policy negocios_ver on public.negocios for select to authenticated using (es_miembro(id));
create policy negocios_editar on public.negocios for update to authenticated using (es_dueno(id)) with check (es_dueno(id));

create policy miembros_ver on public.miembros for select to authenticated using (es_miembro(negocio_id));
create policy miembros_quitar on public.miembros for delete to authenticated
  using (es_dueno(negocio_id) and user_id <> auth.uid());

create policy productos_ver on public.productos for select to authenticated using (es_miembro(negocio_id));
create policy productos_crear on public.productos for insert to authenticated with check (es_dueno(negocio_id));
create policy productos_editar on public.productos for update to authenticated using (es_dueno(negocio_id)) with check (es_dueno(negocio_id));

create policy turnos_ver on public.turnos for select to authenticated using (es_miembro(negocio_id));
create policy ventas_ver on public.ventas for select to authenticated using (es_miembro(negocio_id));
create policy items_ver on public.venta_items for select to authenticated using (es_miembro(negocio_id));

create policy gastos_ver on public.gastos for select to authenticated using (es_miembro(negocio_id));
create policy gastos_crear on public.gastos for insert to authenticated with check (
  es_miembro(negocio_id) and usuario = auth.uid()
  and exists (select 1 from turnos t where t.id = turno_id and t.negocio_id = gastos.negocio_id and t.cerrado is null)
);
create policy gastos_borrar on public.gastos for delete to authenticated using (
  es_miembro(negocio_id)
  and exists (select 1 from turnos t where t.id = turno_id and t.cerrado is null)
);

-- Las ventas, turnos y miembros solo cambian a través de las funciones de abajo,
-- que revisan permisos y mantienen el inventario correcto.

-- ---------- Funciones del sistema ----------

-- Crea un negocio y deja al usuario actual como dueño.
create function public.crear_negocio(p_nombre text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'Debe iniciar sesión'; end if;
  insert into negocios(nombre) values (trim(p_nombre)) returning id into v_id;
  insert into miembros(negocio_id, user_id, rol, email)
    values (v_id, auth.uid(), 'dueno', auth.jwt() ->> 'email');
  return v_id;
end $$;

-- El dueño agrega un cajero que ya creó su cuenta con ese correo.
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

-- El dueño suma o resta existencias (compras, mermas, conteo).
create function public.ajustar_existencia(p_producto bigint, p_delta integer) returns integer
language plpgsql security definer set search_path = public as $$
declare v_neg uuid; v_nueva integer;
begin
  select negocio_id into v_neg from productos where id = p_producto;
  if v_neg is null or not es_dueno(v_neg) then raise exception 'Sin permiso para ajustar este producto'; end if;
  update productos set existencia = greatest(0, existencia + p_delta)
    where id = p_producto returning existencia into v_nueva;
  return v_nueva;
end $$;

create function public.abrir_turno(p_negocio uuid, p_apertura numeric) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not es_miembro(p_negocio) then raise exception 'Sin permiso'; end if;
  if exists (select 1 from turnos where negocio_id = p_negocio and cerrado is null) then
    raise exception 'La caja ya está abierta';
  end if;
  insert into turnos(negocio_id, apertura, abierto_por)
    values (p_negocio, greatest(coalesce(p_apertura, 0), 0), auth.uid()) returning id into v_id;
  return v_id;
end $$;

-- Registra una venta completa: toma los precios de la base de datos,
-- rebaja el inventario y numera el tiquete. Si algo falla, no se guarda nada.
-- p_items: [{"producto_id": 1, "cantidad": 2}, ...]
create function public.registrar_venta(p_negocio uuid, p_items jsonb, p_metodo text, p_pagado numeric, p_mesa text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_turno bigint; v_num integer; v_venta bigint; v_total numeric(12,2) := 0;
  v_pagado numeric(12,2); r record; p record;
begin
  if not es_miembro(p_negocio) then raise exception 'Sin permiso'; end if;
  if p_metodo not in ('Efectivo', 'SINPE Móvil', 'Tarjeta') then raise exception 'Método de pago no válido'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'La venta no tiene productos';
  end if;
  select id into v_turno from turnos where negocio_id = p_negocio and cerrado is null;
  if v_turno is null then raise exception 'La caja está cerrada. Ábrala antes de vender.'; end if;

  update negocios set ultimo_tiquete = ultimo_tiquete + 1 where id = p_negocio returning ultimo_tiquete into v_num;
  insert into ventas(negocio_id, turno_id, numero, usuario, mesa, metodo)
    values (p_negocio, v_turno, v_num, auth.uid(), p_mesa, p_metodo) returning id into v_venta;

  for r in select (e ->> 'producto_id')::bigint as pid, (e ->> 'cantidad')::integer as q
           from jsonb_array_elements(p_items) e loop
    if r.q is null or r.q <= 0 then raise exception 'Cantidad no válida'; end if;
    select id, nombre, precio, existencia into p from productos
      where id = r.pid and negocio_id = p_negocio and activo for update;
    if not found then raise exception 'Producto no encontrado'; end if;
    if p.existencia < r.q then raise exception 'Solo quedan % de %', p.existencia, p.nombre; end if;
    update productos set existencia = existencia - r.q where id = p.id;
    insert into venta_items(venta_id, negocio_id, producto_id, nombre, cantidad, precio)
      values (v_venta, p_negocio, p.id, p.nombre, r.q, p.precio);
    v_total := v_total + r.q * p.precio;
  end loop;

  v_pagado := case when p_metodo = 'Efectivo' then coalesce(p_pagado, v_total) else v_total end;
  if v_pagado < v_total then raise exception 'El pago es menor que el total'; end if;
  update ventas set total = v_total, pagado = v_pagado where id = v_venta;

  return jsonb_build_object('id', v_venta, 'numero', v_num, 'total', v_total, 'pagado', v_pagado);
end $$;

-- Anula un tiquete y devuelve los productos al inventario.
-- Un cajero solo puede anular ventas de la caja abierta; el dueño, cualquiera.
create function public.anular_venta(p_venta bigint) returns void
language plpgsql security definer set search_path = public as $$
declare v record;
begin
  select ve.*, t.cerrado as turno_cerrado into v
    from ventas ve join turnos t on t.id = ve.turno_id where ve.id = p_venta for update of ve;
  if not found or not es_miembro(v.negocio_id) then raise exception 'Venta no encontrada'; end if;
  if v.anulada then raise exception 'Esa venta ya estaba anulada'; end if;
  if v.turno_cerrado is not null and not es_dueno(v.negocio_id) then
    raise exception 'Solo el dueño puede anular ventas de una caja ya cerrada';
  end if;
  update productos pr set existencia = pr.existencia + i.cantidad
    from venta_items i where i.venta_id = p_venta and pr.id = i.producto_id;
  update ventas set anulada = true, anulada_por = auth.uid(), anulada_en = now() where id = p_venta;
end $$;

-- Cierra la caja: calcula el efectivo esperado y guarda lo contado.
create function public.cerrar_turno(p_negocio uuid, p_contado numeric) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t record; v_ef numeric; v_total numeric; v_n integer; v_g numeric; v_esp numeric;
begin
  if not es_miembro(p_negocio) then raise exception 'Sin permiso'; end if;
  select * into t from turnos where negocio_id = p_negocio and cerrado is null for update;
  if not found then raise exception 'No hay caja abierta'; end if;
  select coalesce(sum(total) filter (where metodo = 'Efectivo'), 0), coalesce(sum(total), 0), count(*)
    into v_ef, v_total, v_n from ventas where turno_id = t.id and not anulada;
  select coalesce(sum(monto), 0) into v_g from gastos where turno_id = t.id;
  v_esp := t.apertura + v_ef - v_g;
  update turnos set cerrado = now(), cerrado_por = auth.uid(), esperado = v_esp,
    contado = p_contado, total_ventas = v_total, num_ventas = v_n where id = t.id;
  return jsonb_build_object('esperado', v_esp, 'contado', p_contado, 'total', v_total, 'ventas', v_n);
end $$;

-- ---------- Acceso a tablas (las reglas de arriba limitan qué filas) ----------

revoke all on public.negocios, public.miembros, public.productos, public.turnos,
  public.ventas, public.venta_items, public.gastos from anon;
grant select on public.negocios, public.miembros, public.productos, public.turnos,
  public.ventas, public.venta_items, public.gastos to authenticated;
grant update (nombre) on public.negocios to authenticated;
grant delete on public.miembros to authenticated;
grant insert, update on public.productos to authenticated;
grant insert, delete on public.gastos to authenticated;

-- ---------- Quién puede llamar las funciones ----------

revoke execute on function public.crear_negocio(text), public.agregar_cajero(uuid, text),
  public.ajustar_existencia(bigint, integer), public.abrir_turno(uuid, numeric),
  public.registrar_venta(uuid, jsonb, text, numeric, text), public.anular_venta(bigint),
  public.cerrar_turno(uuid, numeric), public.es_miembro(uuid), public.es_dueno(uuid)
  from public, anon;
grant execute on function public.crear_negocio(text), public.agregar_cajero(uuid, text),
  public.ajustar_existencia(bigint, integer), public.abrir_turno(uuid, numeric),
  public.registrar_venta(uuid, jsonb, text, numeric, text), public.anular_venta(bigint),
  public.cerrar_turno(uuid, numeric), public.es_miembro(uuid), public.es_dueno(uuid)
  to authenticated;
