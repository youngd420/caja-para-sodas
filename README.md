# Caja para sodas

Punto de venta e inventario para sodas y comercios pequeños de Costa Rica, **diseñado para seguir funcionando cuando se va el internet**.

**Demo en vivo:** https://caja-para-sodas.netlify.app/?demo (datos de ejemplo, no requiere cuenta)

![Pantalla de venta](docs/vender.jpg)

## El problema

En muchas sodas la conexión se cae a media hora de almuerzo. Un sistema de caja que depende de la nube deja de cobrar justo cuando más se necesita. Esta app guarda cada venta en el aparato primero y la sincroniza con la nube cuando vuelve la señal, sin que el cajero tenga que hacer nada.

## Qué hace

- **Vender:** comanda por mesa o para llevar, cobro en efectivo (con vuelto), SINPE Móvil o tarjeta, tiquete imprimible con IVA desglosado, o sin IVA para negocios en Régimen Simplificado.
- **Inventario:** existencias que bajan con cada venta, aviso de productos por reponer, ajustes de inventario.
- **Caja:** apertura con fondo, gastos del turno y cierre con arqueo (esperado contra contado).
- **Reportes:** ventas del día, hora más fuerte, productos más vendidos y cierres anteriores.
- **Varios aparatos y usuarios:** cada celular o tablet es una caja; roles de dueño y cajero.
- **Se instala como app** en Android, iPhone o computadora (PWA) y abre sin internet.

![Reportes del día](docs/reportes.jpg)

## Cómo funciona sin internet

```
  Aparato (navegador)                                  Supabase (Postgres)
 ┌───────────────────────────┐   cola de operaciones   ┌──────────────────────────────┐
 │ Venta → guardado local    │ ──────────────────────▶ │ sincronizar(ops)             │
 │ (localStorage + outbox)   │   lotes de 40, con id   │  · aplica cada op en su      │
 │                           │                         │    propia subtransacción     │
 │ Service worker: la app    │ ◀────────────────────── │  · ignora ids ya aplicados   │
 │ abre aunque no haya red   │   estado actualizado    │  · devuelve ok / error       │
 └───────────────────────────┘                         └──────────────────────────────┘
```

- Cada operación (venta, anulación, gasto, apertura y cierre de caja) recibe un **UUID generado en el aparato** y entra a una cola local.
- La función `sincronizar` en Postgres es **idempotente**: registra los ids ya aplicados, así que reenviar un lote después de un corte no duplica ventas.
- Cada operación corre en su propia subtransacción: si una falla (por ejemplo, anular una venta de una caja ya cerrada siendo cajero), las demás se aplican y el error vuelve al aparato para mostrarlo.
- Los tiquetes se numeran por aparato (`UT-0117`), así dos cajas sin red nunca generan el mismo número.
- El **service worker** guarda los archivos de la app (red primero con tiempo límite, caché si no hay señal) y nunca guarda en caché las llamadas a la base de datos.

## Seguridad

- **Row Level Security** en todas las tablas: cada usuario solo ve los datos de los negocios donde es miembro.
- Los clientes no escriben directamente en ventas, turnos ni gastos: todo pasa por la función `sincronizar` (`SECURITY DEFINER`), que valida el rol de cada operación.
- El rol anónimo no tiene acceso; la app solo usa la clave pública de Supabase.

## Tecnologías

| Parte | Uso |
| --- | --- |
| HTML, CSS y JavaScript sin frameworks | Interfaz, sin paso de compilación |
| Supabase (Postgres, Auth, RLS, funciones plpgsql) | Base de datos, cuentas y reglas de acceso |
| Service worker y manifest (PWA) | Funcionamiento sin red e instalación |
| Netlify | Publica la carpeta `web` desde `main` |

## Estructura

```
web/              la app (index.html, app.js, style.css, sw.js, manifest.json, íconos)
supabase/         schema.sql: tablas, políticas RLS y funciones; restaurar.sql: recupera un respaldo
netlify.toml      publicación de la carpeta web
LEEME.md          guía de instalación y operación (en español)
```

## Probarlo en su computadora

```powershell
powershell -ExecutionPolicy Bypass -File servidor-local.ps1
```

Luego abra http://localhost:8080/?demo. Para conectarlo a su propio proyecto de Supabase, siga [LEEME.md](LEEME.md).

## Pendiente

- Factura electrónica de Hacienda
- Impresora térmica por Bluetooth
- Varias sucursales por negocio

---

## English summary

Offline-first point of sale and inventory app for small Costa Rican diners ("sodas"). Sales are stored locally with client-generated UUIDs and pushed through an idempotent Postgres RPC when the connection returns; a service worker keeps the app usable with no network. Built with vanilla JavaScript, Supabase (Postgres, Auth, Row Level Security, plpgsql) and deployed on Netlify as an installable PWA.
