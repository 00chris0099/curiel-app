# Publicar CURIEL en EasyPanel

## Orden de despliegue

1. Toma una copia de PostgreSQL y prueba que se restaura en una base desechable. Ensaya la migración sobre esa copia.
2. Si hay inspectores con cambios sin enviar, deja que los sincronicen con la versión anterior antes de sustituirla. No borres sus datos del navegador.
3. Publica primero la API y comprueba que responda `/api/v1/health`. Luego publica el frontend y recorre los casos de verificación de abajo.

## API

- Construcción Docker con contexto `backend_legacy/`, puerto interno `4000`.
- **No definas un comando de inicio en EasyPanel.** El Dockerfile aplica las migraciones y el seed seguro; falla y no sirve tráfico si hay un error. Si usas otro método, el orden obligatorio es `npm run migrate:all`, `npm run seed:auth`, `npm start`.
- Una sola base PostgreSQL. Para Supabase, usa conexión directa o pooler en modo sesión (no transacción para migraciones) y el certificado CA si lo requiere tu proveedor. En una red privada controlada sin TLS debes autorizarlo explícitamente con `DATABASE_SSL=false` y `DATABASE_ALLOW_PRIVATE_PLAINTEXT=true`; no lo uses por Internet.
- Usa una sola réplica para la cola de exportaciones en memoria y el volumen. Monta `/app/storage/reports` privado y escribible por el usuario `node`; respáldalo por separado. Los exportables temporales se depuran; los informes aprobados en el subdirectorio `final/` no se depuran.
- Conserva también `photo-originals/` dentro de ese volumen: son originales privados de capturas editadas, de hasta 16 MiB. La galería y el PDF usan la versión visible; los originales solo se descargan desde la inspección con permisos. La limpieza de exportaciones no debe tocar esta carpeta. Aplica la migración y despliega la API antes del frontend para admitir la carga de ambas versiones.
- Aplica la migración de medición antes de publicar la web: «Muros y vanos» conserva la medida guardada en modo manual. En modo automático un total incompatible no reemplaza la última medida por cero. La migración no inventa ni restaura valores anteriores que no se conservaron en la base.
- El proxy debe limitar el acceso directo al puerto interno de la API y truncar/omitir el parámetro `token` en accesos a `/api/v1/public/final-report`. Ese parámetro autoriza la descarga hasta vencer. No publiques el volumen como contenido estático.

Variables del servicio (consulta también `backend_legacy/.env.example`):

```env
NODE_ENV=production
PORT=4000
DATABASE_URL=postgresql://usuario:CLAVE@host:5432/curiel?sslmode=verify-full
# DATABASE_MIGRATION_URL=postgresql://usuario_migracion:CLAVE@host:5432/curiel?sslmode=verify-full
# DATABASE_CA_CERT=...
JWT_SECRET=SECRETO_ALEATORIO_UNICO
CORS_ORIGIN=https://app.tudominio.com
FRONTEND_URL=https://app.tudominio.com
BACKEND_URL=https://api.tudominio.com
PDF_STORAGE_PATH=/app/storage/reports
SMTP_HOST=smtp.tudominio.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=...
SMTP_PASSWORD=...
FROM_EMAIL=informes@tudominio.com
CLOUDINARY_CLOUD_NAME=...
CLOUDINARY_API_KEY=...
CLOUDINARY_API_SECRET=...
```

El servidor usa STARTTLS en 587. Si el proveedor requiere TLS implícito en 465, usa `SMTP_SECURE=true`. Escribe un dominio público HTTPS real en `BACKEND_URL` para que el correo al cliente tenga un enlace válido. Los errores de envío se reintentan y se registran por inspección, sin revelar direcciones ni enlaces. `/metrics` requiere un `METRICS_TOKEN` secreto y queda desactivado sin él. Para Prometheus, guarda el mismo token en `monitoring/.metrics-token` o en un secreto montado equivalente.

En una instalación de cero, proporciona una sola vez `BOOTSTRAP_ADMIN_EMAIL` y `BOOTSTRAP_ADMIN_PASSWORD`; luego retíralos. Si la instalación antigua llegó a usar la contraseña inicial conocida, cámbiala antes de dar acceso y revoca sus sesiones. El nuevo seed nunca cambia contraseñas ni permisos de cuentas existentes. Si levantaste el monitoreo con su configuración antigua, también rota la contraseña de Grafana.

## Frontend

Construcción Docker con contexto `frontend/`, puerto interno `80`. Si tu plataforma solo construye desde la raíz, el Dockerfile de la raíz sirve el mismo frontend en el puerto `80`. Configura `VITE_API_URL=https://api.tudominio.com/api/v1`; ese valor también define el destino permitido por el navegador.

## Operación sin integraciones de flujos

Los avisos quedan en la aplicación. El servidor prepara recordatorios cada cinco minutos sin duplicarlos por visita, y genera evaluaciones de la semana concluida los lunes a las 09:00 de Lima. La limpieza automática destructiva de clientes está deshabilitada. Quita del servicio las variables de los webhooks y de autenticación interna antiguos. Desactiva esos flujos obsoletos por separado solo después de verificar la API actualizada.

- El cierre no hace pública ninguna copia del PDF. El enlace firmado enviado al cliente vence en 48 horas; las descargas internas siguen requiriendo sesión y permisos.
- Cuando el servidor confirma «Terminado» y la inspección pasa a revisión, registra la preparación del borrador PDF en PostgreSQL. La API lo genera sin abrir la vista previa, retoma trabajos interrumpidos y reintenta fallos transitorios. El detalle muestra el estado y permite reintentar sin subir fotos de nuevo. No se envía nada al cliente hasta aprobar y solicitar el correo. Aplica la migración antes de iniciar la API actualizada.
- Consulta enlaces públicos históricos sin cambiar la base: `SELECT inspection_id, cached_report_url FROM inspection_summaries WHERE cached_report_url IS NOT NULL;`. Contrasta con el inventario de archivos RAW de Cloudinary: algunos enlaces podrían haberse borrado del historial en versiones anteriores. Revoca solo los artefactos que verifiques, después de guardar su copia privada y validar el impacto.
- «Copias DEPAINSPECT» permite a administradores y arquitectos generar un PDF o Word separado para una inspección finalizada. Usa la versión aprobada cuando existe; si no, se identifica como una reconstrucción de los datos registrados, no como el PDF histórico. Las copias no reproducen firmas, no cambian envíos ni sustituyen el archivo aprobado. No hay generación masiva automática.
- Las copias y sus versiones se conservan en la base y los archivos se guardan bajo `reissues/` en el mismo volumen privado de informes. Incluye ese directorio en el respaldo. Aplica la migración antes de desplegar la API; no migra ni modifica informes anteriores.
- El PDF opcional a Drive usa `GOOGLE_O_CLIENT_ID`, `GOOGLE_O_CLIENT_SECRET` y `GOOGLE_O_REDIRECT_URI` (ruta callback `/api/v1/auth/google/callback`). Word no necesita Drive ni un conversor externo. En Word las ediciones quedan en el archivo descargado.
- Las fotos de informes deben pertenecer a la cuenta Cloudinary configurada o un origen de confianza explícito en `REPORT_IMAGE_HOSTS`. La vista previa y las exportaciones usan el mismo modelo.
- Para inspecciones históricas, inventaría duplicados con `SELECT inspection_id, client_id, count(*) FROM photos WHERE client_id IS NOT NULL AND client_id <> '' GROUP BY inspection_id, client_id HAVING count(*) > 1;`. No se borran datos históricos durante el despliegue.

## Copias programadas

Programa `npm run backup` desde el backend o un servicio dedicado con `pg_dump` y `pg_restore` de versión igual o mayor que el servidor. Pasa `BACKUP_PATH` como directorio privado absoluto y, si puedes, `BACKUP_DATABASE_URL` con permisos de lectura y `DATABASE_BACKUP_CA_FILE` para la CA privada. El comando no publica copias parciales y valida el índice del archivo PostgreSQL. Copia el archivo verificado y el volumen de informes a almacenamiento cifrado fuera del servidor; establece una política de retención. Valida restaurando periódicamente sobre una base **desechable**, nunca sobre producción. Si prefieres programarla en el servidor CURIEL, define `BACKUP_SCHEDULE=0 3 * * *` (03:00 de Lima) y monta el destino privado. El trabajo se habilita solo si se configuran ambos valores. Usa un solo método de programación para no duplicar copias.

## Prueba de aceptación

- Abre una inspección con conexión. Escribe una medida y un hallazgo sin pulsar «Guardar», cierra la pantalla y reábrela sin señal: los borradores deben aparecer. Guárdalos y toma fotos. Recupera conexión desde el listado y espera la confirmación del servidor; corta la señal a mitad de una carga y verifica que cada foto se registre una sola vez y siga visible en miniatura al volver a perder la señal.
- Desde dos dispositivos, edita el mismo campo y reconecta primero el dispositivo con la versión más reciente. La otra edición debe quedar local, con opción a comparar y confirmar. El despliegue de esta versión no elimina pendientes antiguos; las ediciones de área u observación sin referencia previa requieren revisión antes de enviarse. Publica la API antes que el frontend.
- Prueba lo mismo con un borrado: edita en un dispositivo y borra desde la copia antigua del otro. La API exige `expectedUpdatedAt` para borrar áreas, observaciones y fotos. Los pendientes sin versión se revisan con el frontend nuevo; no borres el almacenamiento del navegador al actualizar.
- Con una inspección descargada y Wi-Fi sin respuesta, abre el ambiente: debe mostrar la copia local antes de que responda la API. Si una captura no se puede guardar por falta de espacio, recupera o descarga el original antes de cerrar la pestaña. Si un HEIC no se puede convertir, adjunta una copia JPG.
- Busca una inspección que no esté en la primera página desde escritorio y teléfono.
- Abre la vista previa, descarga PDF y Word y verifica imágenes, firma, texto editable y el porcentaje medido. Aprueba y comprueba que ya no se pueda editar la evidencia.
- Modifica una inspección desde otra sesión con la vista previa abierta: al descargar, la aplicación debe pedir que cargues y revises la versión actual. Confirma que el proxy conserve el encabezado `X-Report-Version`. El archivo aprobado se publica de forma atómica y no reemplaza una copia final existente; verifica que el volumen privado de informes admita enlaces físicos.
- Para la plantilla HTML A4, compara la portada, la tabla junto al plano, una foto principal, la galería de tres columnas por dos filas y la página de firmas. Comprueba que la séptima foto abra otra hoja y que el pie largo se conserve completo en «Detalle de los hallazgos». Verifica la numeración y la vista previa en móvil. Los informes ya archivados mantienen su formato. No requiere una migración de base de datos.
- Los informes nuevos usan el logo DEPAINSPECT incluido en el proyecto y su paleta azul y dorado. No requieren una URL de logo. Los informes archivados conservan su marca anterior. Al actualizar el logo en el futuro, conserva el archivo versionado anterior para recuperar los informes archivados.
- En un informe DEPAINSPECT nuevo, usa dos hallazgos con prioridad distinta y una foto informativa: la galería del ambiente ordena los hallazgos de crítica a baja y deja las fotos informativas al final. Si marcas como principal una evidencia de un hallazgo, debe llevar su prioridad y descripción en una página propia y no repetirse en la galería.
- Solicita un correo de prueba: prueba el enlace válido, manipulado y vencido. Verifica que el proxy no registre el token.
- En una inspección finalizada, comprueba «Entrega del informe» como admin o arquitecto. Reintenta un envío agotado o reenvía después del intervalo de cinco minutos: la cola usa el PDF aprobado original, renueva el enlace al procesarlo y rechaza solicitudes duplicadas mientras el envío está en curso. El estado «aceptado» no certifica la recepción del cliente. Valida con el SMTP, HTTPS y volumen de informes reales del entorno antes de habilitarlo a clientes.
- Confirma que los usuarios no puedan acceder a la evidencia de otra cuenta, y que una base incompleta no marque el servicio saludable.

### Prueba local reproducible del informe

En `backend_legacy/`, sobre una base PostgreSQL **vacía, local y desechable** cuyo nombre termine en `_test`, ejecuta primero las migraciones. Configura `NODE_ENV=test`, `DATABASE_URL` y un `JWT_SECRET` exclusivo de prueba. Para el buzón SMTP local usa un certificado de prueba con SAN `localhost` y `127.0.0.1`: asigna sus rutas a `CURIEL_TEST_TLS_CERT` y `CURIEL_TEST_TLS_KEY`, y haz que Node confíe en el certificado local mediante `NODE_EXTRA_CA_CERTS`. Ejecuta `npm run test:report-acceptance`. Puedes pasar una carpeta de salida con `npm run test:report-acceptance -- RUTA` para conservar el PDF y Word ficticios.

La prueba confirma que el PDF se prepara sin abrir la vista previa, incluso al retomar un trabajo interrumpido. Verifica la foto principal, la galería de siete fotos (6+1), la descripción larga y la versión de PDF y Word antes y después de aprobar. También genera una copia DEPAINSPECT sin alterar el informe o enlace original y prueba la reconstrucción de una inspección sin versión aprobada guardada. El buzón local recibe un único mensaje después de la aprobación; el enlace alterado o vencido se rechaza. Usa imágenes sintéticas y no conecta con Cloudinary ni con un SMTP externo.

Para recorrer también la aplicación web de campo, compila `frontend/` y agrega `CURIEL_QA_BROWSER=1` al ejecutar esa misma prueba. Chrome abre la app compilada en un puerto local, simula la desconexión, verifica Atrás, recarga, edición al tocar la tarjeta y subida por la API. Usa una imagen de prueba y almacenamiento simulado en vez de Cloudinary, no sustituye la prueba de cámara física.

### Criterio de salida de preproducción

1. Usa servicios de preproducción separados de producción, una inspección ficticia y un buzón controlado. Prepara un ambiente con siete fotos de hallazgos, una foto principal adicional y un pie largo. Pulsa «Terminado» pero **todavía no abras el visor**.
2. Con la inspección en **Lista para revisión**, ejecuta desde el proyecto (reemplaza los valores de ejemplo):

   ```text
   npm --prefix backend_legacy run verify:report-deployed -- antes https://api-pruebas.ejemplo.com https://app-pruebas.ejemplo.com ID_INSPECCION
   ```

   El verificador espera primero el borrador automático, antes de abrir la vista previa. Luego comprueba por HTTPS la salud de la API, que el navegador pueda leer la versión, la marca, la galería y las descargas. Guarda el campo `version`. Necesitas el token de acceso de una sesión de admin o arquitecto de **pruebas**. Pégalo solo cuando lo solicite la terminal local: no se muestra, no se pasa como argumento y no debe compartirse. Tras ese paso abre el visor y comprueba visualmente el logo, la foto principal, las hojas 6+1 y el texto largo; abre el Word en tu editor y edita un párrafo.
3. Aprueba la inspección desde la aplicación con el envío al buzón de pruebas. Verifica que llegue un solo mensaje con el asunto **Tu informe de inspección DEPAINSPECT**. Una vez recibido, ejecuta:

   ```text
   npm --prefix backend_legacy run verify:report-deployed -- aprobado https://api-pruebas.ejemplo.com https://app-pruebas.ejemplo.com ID_INSPECCION VERSION_ANTES
   ```

   La terminal pide el token y el enlace en privado. El verificador comprueba que el enlace funcione sin iniciar sesión, que rechace un token inválido, que la versión no haya cambiado y que el enlace entregue exactamente el mismo PDF que la descarga del revisor. El comando no aprueba ni envía correos: solo consulta, lee y solicita las exportaciones necesarias para la prueba.
4. Durante un reinicio autorizado **solo del servicio de preproducción**, vuelve a ejecutar `aprobado` pasando la `huellaPdf` de la corrida anterior como último argumento. Hazlo antes de abrir de nuevo el visor: el comando comprueba primero que el enlace siga entregando el archivo publicado, sin regenerarlo. Verifica además que el proxy no registre el token y que no aparezca otro correo al transcurrir varios ciclos de la cola.
5. En Android o iPhone, abre previamente la inspección, corta la señal y guarda una observación con foto girada o marcada. Cierra y reabre la aplicación: debe recuperar el área, mostrar la observación en la cola y permitir `Terminado` solo cuando corresponda. Si cortas la señal durante la subida y luego la recuperas, comprueba una sola evidencia y que el original siga descargable. Repite con permisos de cámara denegados y con la galería como alternativa. Las pruebas locales no sustituyen este recorrido: el navegador controla la cámara y el espacio disponible.
6. Como admin o arquitecto, genera una copia DEPAINSPECT de la visita finalizada. Comprueba que el enlace del cliente siga entregando la misma `huellaPdf` y que no se envíe otro correo. Conserva solo el resumen de la consola y la evidencia ficticia, sin URL firmada ni credenciales. Si falla el proxy, el volumen, la cámara, el correo o el resultado visual, corrige y repite la prueba antes de publicar.
