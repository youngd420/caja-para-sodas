# Caja para sodas

Sistema de punto de venta para sodas y comercios pequeños: vender, inventario, caja diaria y reportes.
Cada negocio tiene su propia cuenta y sus datos quedan en la nube (Supabase). El dueño ve los reportes desde su celular.

## Funciona sin internet

- Internet solo se necesita **la primera vez** que se entra en cada aparato (el día de la instalación). La sesión queda guardada.
- Sin red se puede abrir caja, vender, cobrar, anular, registrar gastos, ajustar existencias y cerrar caja.
- Todo se guarda primero en el aparato y entra a una cola. Cuando vuelve la conexión se envía solo, en orden.
  Cada operación lleva un identificador único: si se corta la red a medio envío y se reenvía, no se duplica.
- El indicador de arriba dice el estado: **En línea · al día**, **Sin internet · 5 por enviar**, **Enviando…**.
- La app queda guardada en el aparato (service worker), así que abre aunque no haya internet. En la tablet o celular se puede instalar como aplicación desde el menú del navegador ("Agregar a pantalla principal" o "Instalar").
- Cada aparato tiene un código de dos letras y numera sus tiquetes (`K7-0001`, `K7-0002`…), así dos cajas sin red nunca repiten número.
- Necesitan internet solo las tareas del dueño: crear productos, cambiar precios, agregar cajeros y cambiar el nombre del negocio.
- Si el servidor rechaza alguna operación (por ejemplo, un cajero anulando una venta de una caja ya cerrada), aparece en **Ajustes** con el motivo.
- Antes de cerrar sesión hay que esperar a que no quede nada por enviar; la app no deja salir si hay operaciones pendientes.

## Qué hay en esta carpeta

| Archivo | Para qué sirve |
| --- | --- |
| `supabase/schema.sql` | Crea la base de datos, las reglas de seguridad y las funciones (vender, anular, cerrar caja). |
| `web/index.html`, `web/style.css`, `web/app.js` | La app. No necesita compilarse. |
| `supabase/restaurar.sql` | Recupera un respaldo descargado desde la app. |
| `web/sw.js`, `web/manifest.json`, `web/icon.svg` | Hacen que la app abra sin internet y se pueda instalar. Al publicar cambios, suba el número de `VERSION` en `sw.js`. |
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

**Ya está publicada en https://caja-para-sodas.netlify.app.**

- El código está en GitHub, en el repositorio público `youngd420/caja-para-sodas`.
- Las publicaciones automáticas están **detenidas** para no gastar créditos de Netlify: subir cambios a GitHub no cambia la app publicada. Para publicar una versión nueva, en Netlify vaya a **Project configuration > Build & deploy > Build settings > Configure**, elija **Active builds**, guarde y luego use **Deploys > Trigger deploy**. Después vuelva a dejarlo en **Stopped builds**. `netlify.toml` le indica que publique la carpeta `web`.
- La dirección principal es pública. Las versiones de prueba (Deploy Previews) son privadas.
- En Supabase, el **Site URL** es esa dirección, así que los correos de confirmación llevan ahí.

Para publicar en otra cuenta de Netlify: **Import from Git**, elija el repositorio y Netlify toma la configuración de `netlify.toml`. Después ponga la nueva dirección en Supabase (paso 1.3).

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
- Turnos, ventas, anulaciones, gastos, cierres y ajustes solo entran por la función `sincronizar`, que revisa el rol de quien envía y aplica cada operación por separado: si una falla, las demás se guardan igual.
- Las ventas guardan el precio que se cobró en el momento, aunque el dueño lo cambie después.
- Si una venta hecha sin red deja el inventario en negativo en la nube, se registra igual (la venta ya ocurrió) y la existencia queda en 0.
- Cada aparato es una caja. El nombre de la caja se cambia en Ajustes cuando está cerrada.

## Pendiente para el plan Completo

- **Factura electrónica ante Hacienda:** conectar el caso `'venta'` de `aplicar_op()` en `supabase/schema.sql` (las ventas llegan por `sincronizar()`) con un proveedor de facturación autorizado. Ojo: una venta hecha sin internet llega al servidor hasta que el aparato vuelve a conectarse.
- **Impresora térmica:** hoy el botón Imprimir usa la impresora del sistema operativo. Para imprimir directo a una térmica de 58/80 mm hace falta configurarla como impresora de Windows o Android.
- **Varias sucursales:** la base ya permite que un usuario pertenezca a varios negocios, pero la app abre el primero.

## Respaldo

- El dueño descarga una copia completa en **Ajustes > Respaldo** (archivo `.json` con productos, turnos, ventas, gastos y cierres). Guárdela fuera del aparato, por ejemplo en Google Drive.
- Es manual: el plan gratuito de Supabase no hace respaldos automáticos. La app avisa al cerrar la caja si pasaron más de 7 días.
- El archivo tiene ventas y correos del personal: no lo suba a este repositorio, que es público.
- Para recuperarla: siga las instrucciones al inicio de `supabase/restaurar.sql`. Solo agrega lo que falta; no borra nada.
