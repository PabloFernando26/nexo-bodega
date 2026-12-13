# Nexo Bodega

[![Pruebas](https://github.com/PabloFernando26/nexo-bodega/actions/workflows/ci.yml/badge.svg)](https://github.com/PabloFernando26/nexo-bodega/actions/workflows/ci.yml)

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
- Cuentas y sesiones con contraseña cifrada, tres roles y bloqueo temporal tras varios intentos fallidos.
- Responsable identificado en cada movimiento; el administrador y el jefe pueden consultar el historial completo.
- Auditoría de acceso, cuentas, productos y ubicaciones.
- KPI de entradas y salidas de 30 días, productos con más salidas y actividad por responsable.

## Iniciar

Requiere **Node.js 22.13 o superior**. No requiere `npm install`.

Si Windows PowerShell muestra **“node no se reconoce”**, instala la versión LTS con WinGet:

```powershell
winget install --id OpenJS.NodeJS.LTS --exact --source winget
```

Cierra PowerShell y abre una ventana nueva para que se actualice `PATH`. Comprueba la instalación con `node --version` y, dentro de la carpeta del proyecto, ejecuta `node src/server.js`. También puedes usar el [instalador oficial de Node.js](https://nodejs.org/en/download/) si WinGet no está disponible.

```bash
node src/server.js
```

Abre [http://localhost:3000](http://localhost:3000). La primera ejecución carga datos de ejemplo y crea `data/bodega.sqlite`. **La primera persona que abra la aplicación crea la cuenta de administrador** con su propia contraseña de al menos 12 caracteres. No hay credenciales predeterminadas. Desde **Usuarios** podrá crear las cuentas del jefe de bodega y de los trabajadores.

Para comenzar con una base vacía:

```bash
DEMO_SEED=0 node src/server.js
```

En PowerShell:

```powershell
$env:DEMO_SEED='0'; node src/server.js
```

Puedes configurar `PORT`, `HOST` y `DB_PATH` como variables de entorno. Por defecto escucha solo en `127.0.0.1`. La base de datos y los archivos `.env` están excluidos de Git.

## Roles y permisos

| Acción | Administrador | Jefe de bodega | Trabajador |
| --- | :---: | :---: | :---: |
| Ver existencias y alertas | Sí | Sí | Sí |
| Registrar entradas, salidas y traslados | Sí | Sí | Sí |
| Ajustar stock por conteo | Sí | Sí | No |
| Crear y editar productos o ubicaciones | Sí | Sí | No |
| Ver historial completo y auditoría | Sí | Sí | Solo sus movimientos |
| Ver costos, reportes y KPI de supervisión | Sí | Sí | No |
| Crear, editar, desactivar usuarios y restablecer contraseñas | Sí | No | No |

Las restricciones se aplican en el servidor, además de ocultar las acciones no permitidas en la interfaz. Cada usuario puede cambiar su clave desde **Clave**. Las sesiones duran ocho horas y se invalidan cuando se desactiva la cuenta o se cambia o restablece la contraseña. Las contraseñas se derivan con `scrypt` y cada sesión usa un token aleatorio guardado como hash.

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

La API usa JSON y ofrece `/api/setup`, `/api/auth/login`, `/api/auth/me`, `/api/auth/logout`, `/api/auth/change-password`, `/api/users`, `/api/audit`, `/api/products`, `/api/products/lookup?code=`, `/api/locations`, `/api/movements`, `/api/overview`, `/api/insights` y `/api/export/*.csv`. Las escrituras de stock usan transacciones `BEGIN IMMEDIATE`, claves foráneas y restricciones de no negatividad.

Al abrir una base creada con la versión anterior, se agrega la columna de responsable sin eliminar movimientos. Los movimientos antiguos aparecen como **Sistema / demo** porque no existía información para identificar a quien los realizó.

## Pruebas

```bash
node --test
```

## Alcance

Esta versión admite **varias cuentas y roles en una sola instalación local**, pero no sincroniza equipos ni ofrece un servidor de producción. Para usarla en una empresa conectada en red hacen falta HTTPS, respaldos automatizados, monitoreo y una estrategia de despliegue. El acceso a cámara depende del navegador y de un contexto seguro (`localhost` o HTTPS); el lector USB y el ingreso manual siguen disponibles.

## Ideas de evolución

- Órdenes de compra y recepción contra proveedor.
- Gestión de lotes, fechas de vencimiento y números de serie.
- Inicio de sesión único empresarial y recuperación de cuenta.
- Conteos cíclicos y conciliación de diferencias.
- Impresión de etiquetas con códigos de barras.

