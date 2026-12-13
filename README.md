# Nexo Bodega

Sistema de gestión de inventario para una bodega pequeña o mediana. Permite identificar un producto por **código de barras o SKU**, escanearlo una sola vez y registrar una cantidad completa (por ejemplo, 120 unidades). El proyecto está diseñado como una pieza de portafolio: funciona, tiene pruebas y no necesita instalar paquetes.

## Funcionalidades

- Catálogo con SKU y código de barras únicos, categoría, proveedor, costo, unidad, stock mínimo y objetivo.
- Entradas, salidas, ajustes por conteo físico y traslados entre ubicaciones.
- Escaneo con lector USB (entrada de teclado), búsqueda manual y cámara cuando `BarcodeDetector` esté disponible en el navegador.
- Existencias por ubicación, validación de stock insuficiente e historial auditable con antes/después, fecha y referencia.
- Panel de indicadores, actividad de la semana y alertas de stock.
- **Reposición inteligente:** estima días restantes con las salidas de los últimos 30 días y sugiere una cantidad a pedir.
- Exportación CSV de productos y los últimos 500 movimientos.
- Interfaz adaptable a escritorio y móvil.

## Iniciar

Requiere **Node.js 22.13 o superior**. No requiere `npm install`.

```bash
node src/server.js
```

Abre [http://localhost:3000](http://localhost:3000). La primera ejecución carga datos de ejemplo y crea `data/bodega.sqlite`. Para comenzar con una base vacía:

```bash
DEMO_SEED=0 node src/server.js
```

En PowerShell:

```powershell
$env:DEMO_SEED='0'; node src/server.js
```

Puedes configurar `PORT`, `HOST` y `DB_PATH` como variables de entorno. Por defecto escucha solo en `127.0.0.1`. La base de datos y los archivos `.env` están excluidos de Git.

## Flujo de escaneo

1. En **Movimientos**, escanea el código con un lector USB, usa la cámara o escribe el código/SKU.
2. Elige **Entrada**, **Salida**, **Traslado** o **Ajuste**.
3. Escribe la cantidad total. En un ajuste, esta cifra es el resultado del conteo físico.
4. Selecciona ubicación y guarda. El inventario se actualiza en una transacción SQLite.

## Arquitectura

```text
public/          Interfaz HTML, CSS y JavaScript
src/server.js    Servidor HTTP, rutas API y exportaciones CSV
src/db.js        Esquema SQLite, validaciones y lógica de inventario
tests/           Pruebas de flujos HTTP y reglas de stock
```

La API usa JSON y ofrece `/api/products`, `/api/products/lookup?code=`, `/api/locations`, `/api/movements`, `/api/overview`, `/api/insights` y `/api/export/*.csv`. Las escrituras de stock usan transacciones `BEGIN IMMEDIATE`, claves foráneas y restricciones de no negatividad.

## Pruebas

```bash
node --test
```

## Alcance

Esta versión es una aplicación **local de un solo operador**. No incluye autenticación ni sincronización entre equipos. Para usarla en una empresa con varios usuarios harían falta cuentas, permisos, respaldos automatizados y despliegue seguro. El acceso a cámara depende del navegador y de un contexto seguro (`localhost` o HTTPS); el lector USB y el ingreso manual siguen disponibles.

## Ideas de evolución

- Órdenes de compra y recepción contra proveedor.
- Gestión de lotes, fechas de vencimiento y números de serie.
- Roles, autenticación y auditoría por usuario.
- Conteos cíclicos y conciliación de diferencias.
- Impresión de etiquetas con códigos de barras.

