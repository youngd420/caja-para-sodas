-- =====================================================================
-- Recuperar un respaldo descargado desde la app (Ajustes > Respaldo).
-- Supabase > SQL Editor > New query:
--   1. Copie este archivo.
--   2. Reemplace PEGUE_AQUI por todo el contenido del archivo .json.
--   3. Run.
--
-- Agrega solo lo que falta: no borra ni cambia lo que ya existe. Sirve para el mismo
-- proyecto o para uno nuevo con schema.sql ya aplicado. En un proyecto nuevo, primero
-- cree las cuentas; si no son las mismas, el dueño se agrega a mano en "miembros".
-- =====================================================================

create or replace function pg_temp.restaurar(d jsonb) returns text language plpgsql as $f$
begin
  if d->>'formato' is distinct from 'caja-para-sodas' then raise exception 'Este archivo no es un respaldo de la caja'; end if;

  insert into public.negocios select * from jsonb_populate_record(null::public.negocios, d->'negocio') on conflict do nothing;

  insert into public.miembros
    select m.* from jsonb_populate_recordset(null::public.miembros, d->'miembros') m
    where exists (select 1 from auth.users u where u.id = m.user_id) on conflict do nothing;

  insert into public.productos overriding system value
    select * from jsonb_populate_recordset(null::public.productos, d->'productos') on conflict do nothing;

  -- Las cuentas que ya no existen quedan en blanco.
  insert into public.turnos
    select (jsonb_populate_record(null::public.turnos, x || jsonb_build_object(
      'abierto_por', (select id from auth.users where id = (x->>'abierto_por')::uuid),
      'cerrado_por', (select id from auth.users where id = (x->>'cerrado_por')::uuid)))).*
    from jsonb_array_elements(d->'turnos') x on conflict do nothing;

  insert into public.ventas
    select (jsonb_populate_record(null::public.ventas, x || jsonb_build_object(
      'usuario', (select id from auth.users where id = (x->>'usuario')::uuid),
      'anulada_por', (select id from auth.users where id = (x->>'anulada_por')::uuid)))).*
    from jsonb_array_elements(d->'ventas') x on conflict do nothing;

  insert into public.venta_items overriding system value
    select * from jsonb_populate_recordset(null::public.venta_items, d->'venta_items') on conflict do nothing;

  insert into public.gastos
    select (jsonb_populate_record(null::public.gastos, x || jsonb_build_object(
      'usuario', (select id from auth.users where id = (x->>'usuario')::uuid)))).*
    from jsonb_array_elements(d->'gastos') x on conflict do nothing;

  -- Los próximos productos y líneas siguen después del número más alto.
  perform setval(pg_get_serial_sequence('public.productos', 'id'), greatest((select max(id) from public.productos), nextval(pg_get_serial_sequence('public.productos', 'id'))));
  perform setval(pg_get_serial_sequence('public.venta_items', 'id'), greatest((select max(id) from public.venta_items), nextval(pg_get_serial_sequence('public.venta_items', 'id'))));

  return format('Respaldo del %s: %s ventas revisadas', d->>'creado', jsonb_array_length(d->'ventas'));
end $f$;

select pg_temp.restaurar($respaldo$PEGUE_AQUI$respaldo$::jsonb);
