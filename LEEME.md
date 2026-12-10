# Caja para sodas

Sistema de punto de venta para sodas y comercios pequeños: vender, inventario, caja diaria y reportes.
Cada negocio tiene su propia cuenta y sus datos quedan en la nube (Supabase). El dueño ve los reportes desde su celular.

## Qué hay en esta carpeta

| Archivo | Para qué sirve |
| --- | --- |
| `supabase/schema.sql` | Crea la base de datos, las reglas de seguridad y las funciones (vender, anular, cerrar caja). |
| `web/index.html`, `web/style.css`, `web/app.js` | La app. No necesita compilarse. |
| `web/config.js` | Dirección y clave pública de su proyecto de Supabase. |
| `servidor-local.ps1` | Abre la app en `http://localhost:8080` para probarla en su computadora. |

Si `config.js` no tiene la dirección de Supabase, la app abre en **modo demostración** con datos de ejemplo guardados solo en ese navegador. Sirve para enseñársela a clientes. Con Supabase configurado, se puede forzar la demo agregando `?demo` al final de la dirección.

## Probar en su computadora

```powershell
powershell -ExecutionPolicy Bypass -File servidor-local.ps1
```

Luego abra http://localhost:8080 en el navegador.

## Poner la app en línea (una sola vez)

### 1. Base de datos en Supabase

1. Cree una cuenta en https://supabase.com y un proyecto nuevo. Región sugerida: la más cercana a Costa Rica que ofrezcan (por ejemplo, us-east).
2. Entre a **SQL Editor**, cree una consulta nueva, pegue todo el contenido de `supabase/schema.sql` y presione **Run**.
3. En **Authentication > URL Configuration**, ponga en **Site URL** la dirección donde publicará la app (paso 2). Así funcionan los enlaces de confirmación de correo.
4. En **Project Settings > API** copie la **Project URL** y la clave **publishable** (o **anon**).
   Nunca use la clave **secret** o **service_role** en la app.

### 2. Conectar la app

Abra `web/config.js` y pegue los dos datos:

```js
SUPABASE_URL: 'https://xxxxxxxx.supabase.co',
SUPABASE_KEY: 'sb_publishable_xxxxxxxx',
```

### 3. Publicar la app

La forma más simple es Netlify:

1. Cree una cuenta en https://app.netlify.com.
2. En **Add new site > Deploy manually**, arrastre la carpeta `web`.
3. Netlify le da una dirección como `https://caja-sodas.netlify.app`. Póngala también en Supabase (paso 1.3).

Si sube este repositorio a GitHub, Netlify puede publicar solo cada vez que guarde cambios: en **Import from Git** elija el repositorio y ponga `web` como carpeta de publicación.

## Dar de alta un negocio nuevo

1. El dueño abre la app, elige **Crear cuenta**, confirma su correo y entra.
2. Escribe el nombre del negocio. Queda como dueño.
3. Agrega sus productos en **Inventario**.
4. Cada cajero crea su propia cuenta en la app. Luego el dueño lo agrega en **Ajustes** con el correo del cajero.

## Qué puede hacer cada quien

| Acción | Dueño | Cajero |
| --- | --- | --- |
| Abrir y cerrar caja, vender, registrar gastos | Sí | Sí |
| Anular tiquetes de la caja abierta | Sí | Sí |
| Anular tiquetes de cajas ya cerradas | Sí | No |
| Crear productos, cambiar precios, ajustar existencias | Sí | No |
| Agregar o quitar cajeros | Sí | No |

Estas reglas las aplica la base de datos, no solo la pantalla: un cajero no puede saltárselas.

## Cómo está hecha la seguridad

- Cada tabla tiene reglas por fila: un usuario solo ve los datos de los negocios a los que pertenece.
- Las ventas se registran con la función `registrar_venta`, que toma los precios de la base de datos (no del navegador), rebaja el inventario y numera el tiquete en un solo paso. Si algo falla, no se guarda nada.
- Solo puede haber una caja abierta por negocio.

## Pendiente para el plan Completo

- **Factura electrónica ante Hacienda:** conectar `registrar_venta` con un proveedor de facturación autorizado.
- **Impresora térmica:** hoy el botón Imprimir usa la impresora del sistema operativo. Para imprimir directo a una térmica de 58/80 mm hace falta configurarla como impresora de Windows o Android.
- **Varias sucursales:** la base ya permite que un usuario pertenezca a varios negocios, pero la app abre el primero.
