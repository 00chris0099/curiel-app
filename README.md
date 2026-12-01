# CURIEL · Inspecciones técnicas

Aplicación web instalable para agendar inspecciones, registrar áreas y evidencias en campo, revisar el trabajo y descargar informes PDF y Word editable.

- `frontend/`: React, TypeScript y Vite; incluye la PWA para trabajo móvil.
- `backend_legacy/`: API Express, Prisma y una base PostgreSQL unificada.
- No hay una app nativa ni un ejecutor de paquetes en la raíz.

## Puesta en marcha local

Usa Node.js 24 LTS y una base PostgreSQL de desarrollo separada. Copia los archivos `.env.example` de cada paquete y configura la base, un secreto JWT único y las URL del frontend y backend. Para crear el primer administrador, configura los dos valores `BOOTSTRAP_ADMIN_*` antes del seed y retíralos al terminar. El seed no restablece cuentas existentes.

```bash
npm --prefix backend_legacy ci
npm --prefix backend_legacy exec -- prisma generate
npm --prefix backend_legacy run migrate:all
npm --prefix backend_legacy run seed:auth
npm --prefix backend_legacy run dev
```

En otra terminal:

```bash
npm --prefix frontend ci
npm --prefix frontend run dev
```

Para pruebas: parte de una base PostgreSQL desechable cuyo nombre termine en `_test` y ejecuta las pruebas de cada paquete. No apuntes el conjunto a bases de otros entornos. Usa `npm --prefix frontend run build` antes de publicar.

## Informes y sincronización

El visor carga HTML sin esperar el PDF. PDF y DOCX salen de los mismos datos, sin un servicio de conversión externo. Al finalizar, CURIEL fija la versión y prepara el PDF en segundo plano. Si eliges notificar al cliente, se envía por SMTP un enlace HTTPS privado con vencimiento de 48 horas.

Abre la ejecución de la inspección con conexión antes de salir a campo. Los formularios conservan un borrador por ambiente; pulsa «Guardar» para incorporar el cambio a la inspección. «Guardado en este teléfono» indica que el cambio está en la cola local; «Confirmado por el servidor» indica que la API ya lo recibió. La cola se reanuda desde cualquier pantalla protegida mientras la aplicación esté abierta. Si dos dispositivos cambian el mismo dato, CURIEL conserva la versión local y pide compararla antes de volver a enviarla.

Las fotos pendientes conservan su archivo original; las que el servidor confirma pueden mantener una miniatura local. «Guardar fotos para usar sin conexión» prepara miniaturas de fotos existentes hasta el límite de almacenamiento. Las copias se separan por cuenta y no se cifran en el navegador. No borres los datos de la PWA ni cambies de navegador mientras queden cambios pendientes. El modo sin conexión no reemplaza una copia de seguridad.

Los recordatorios, evaluaciones, entrega de informes y auditoría se ejecutan en el backend. Para despliegue, copias de seguridad y verificación en un entorno de pruebas, consulta [EasyPanel](DEPLOY_EASYPANEL.md). Los informes y planes de fases anteriores quedan como registro histórico.
