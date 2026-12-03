# DEPAINSPECT: línea base de validación

## Qué está publicado y qué no

- GitHub `00chris0099/curiel-app`: `main` apunta a `37ced29`; `codex/depainspect-release` en GitHub apunta a `7550902`. La rama local de trabajo parte de `37ced29`, con correcciones adicionales sin publicar. No confundir la rama local con el estado de producción.
- EasyPanel: `/inspections/` responde con HTTP 200 y sirve `index-D8beGMnR.js`. La API responde `operational` en `/api/v1/health`. Ninguna de las dos respuestas identifica el commit desplegado. Consultar el SHA del despliegue activo de cada servicio antes de atribuirle una corrección.
- QA-82 es referencia visual de lo que estaba publicado, no un informe que se deba editar ni regenerar. Las capturas muestran el título anterior en portada y el espacio bajo el plano en métricas. No se borran ni reemplazan inspecciones o informes aprobados.

## Validación local de la fase 1

- Frontend: **207 pruebas pasaron** y la compilación terminó. Quedan por revisar un aviso de sintaxis CSS y el tamaño del paquete inicial; no se atribuye a ellos el fallo del visor sin reproducirlo.
- Backend: **75 pruebas pasaron** en PostgreSQL local desechable, incluidas ejecución de inspecciones, metraje, preparación del informe y verificación de descargas. La prueba de aceptación llegó al cierre, generó el PDF automático y descargó PDF y Word de la misma versión; también comprobó la aprobación y las copias sin sobrescribir el original. No se ejecutó la variante automatizada de navegador, no se probó en un teléfono físico y no se modificó producción.

## Qué conservar del trabajo local

- Cámara del sistema y flujo de galería separados; recuperación de borradores; sincronización con protección de reintentos y conflictos. La prueba de navegador no sustituye el paso real de confirmar una foto en un celular.
- Muros y vanos automáticos. Una medición incompleta o incompatible no equivale a cero ni permite terminar la inspección como válida. Se conservan los límites de texto y el contenido histórico.
- Plantilla DEPAINSPECT con foto principal, galería de hasta seis fotos por hoja, PDF y Word nativo, preparación del borrador al cerrar y archivo por versión. La maqueta nueva organiza las observaciones largas o sin foto dentro del ambiente. Aún existe una ruta de compatibilidad que usa el encabezado antiguo; no es la referencia para nuevos informes.
- La fase 1 comprobó OpenRouter de forma aislada. La integración posterior se detalla en la fase 3. No se identificaron referencias a n8n en el código activo del frontend, backend o automatizaciones de GitHub; los documentos históricos no habilitan una integración.

## Inspección ficticia de referencia

Reutilizar `backend_legacy/scripts/acceptance-inspection-report.js` en una base PostgreSQL **local**, vacía y terminada en `_test`; usa un buzón TLS local sin entrega de correos reales. La prueba del navegador es opcional (`CURIEL_QA_BROWSER=1`) y requiere un frontend compilado. Nunca apuntar esta prueba a la base desplegada.

- Cliente ficticio, inspector de prueba, fachada y plano sintéticos. Declara **50 m²**: Centro de lavado aporta **6 m²**, Sala y comedor **42 m²**, y muros y vanos debe calcular **2 m² (4 %)**. Un área temporal que genere un exceso deja el valor pendiente; al eliminar esa área de prueba, el cálculo vuelve a **2 m²**.
- Una foto principal fuera de la galería, seis fotos en la primera hoja y una en la siguiente. Varios niveles de prioridad, un texto largo con una frase de control al final y una observación sin foto. Las pruebas de la plantilla cubren por separado el caso histórico que supera los límites de edición y las dos imágenes ficticias de firmas.
- La misma versión debe estar disponible en la vista previa, el PDF y el Word. Reintentar o consultar desde dos sesiones no debe crear copias innecesarias ni cambiar el PDF archivado. La prueba de copias verifica que el original no sea reemplazado.

## Plantilla de la fase 2

- La plantilla v4 centra **FACHADA DE EDIFICIO** en la portada y coloca la nota de muros y vanos debajo del plano en PDF y Word. El texto que supera el espacio disponible continúa en una hoja métrica, y si no hay nota no se presenta el bloque.
- Los informes nuevos y las copias nuevas no generan la sección **Detalle de los hallazgos**: las observaciones sin foto o extensas siguen en su ambiente. Se conserva el cierre con Conclusiones y las fotos de firma disponibles en la última página, sin líneas añadidas. Las copias de consulta no reutilizan las firmas del archivo aprobado.
- Se conserva la versión de los informes ya aprobados. La revisión pública de EasyPanel no identifica el commit activo y el cambio de plantilla no implica un despliegue.
- Pasaron **30 pruebas del informe** y la aceptación con una inspección ficticia, PDF automático y DOCX editable. La revisión visual de PDF y Word incluyó un caso largo con doce áreas y 26 líneas de notas; la nota empieza debajo del plano y continúa dentro de métricas, sin perder líneas.

## Conclusiones de la fase 3

- El cierre sincronizado prepara una conclusión local y, si la integración está habilitada y hay observaciones comparables, solicita una selección a `openrouter/free` en segundo plano. La petición contiene solo referencias temporales, especialidad, prioridad y etiquetas técnicas de una lista fija. No envía texto libre, nombres, direcciones, fotos ni firmas.
- OpenRouter no decide el estado, los conteos, las frases factuales ni las recomendaciones. El servidor arma la síntesis con lo registrado por el inspector, sin contar el cálculo automático de muros y vanos como hallazgo técnico. Una respuesta incompleta, no verificable o que no confirme costo cero no se usa y no se repite para la misma versión. La generación y descarga del informe no dependen de la llamada externa.
- En **Inspección → Lista para revisión → Conclusiones del informe**, un administrador o arquitecto puede revisar la síntesis, usar o editar la conclusión general y pulsar **Guardar revisión**. Esto prepara otra versión del PDF/Word; no envía al cliente ni sobrescribe un informe aprobado.
- Para el despliegue, dejar que el backend aplique la migración de Prisma con el arranque habitual. En las variables privadas de `curielbackend`, usar `OPENROUTER_CONCLUSIONS_ENABLED=true` y `OPENROUTER_API_KEY` solo si se va a activar. Si se omiten, la opción local sigue funcionando. No poner la clave en `curielapp`, no subirla a GitHub y no copiarla al chat. Para una prueba con datos ficticios y una sola llamada: `npm --prefix backend_legacy run test:openrouter-conclusion -- --integration`.
- La prueba real de la integración con datos ficticios devolvió HTTP 200 y costo cero confirmado por OpenRouter. Esto no garantiza disponibilidad ni cuota ilimitada. También se verificaron localmente el fallo del proveedor, una propuesta desactualizada y los permisos de revisión.

## Validación de campo e informes de la fase 4

- La palanca distingue entre tener señal y tener acceso a la API. Si se pierde la conexión, se desactiva sola y no permite encenderla hasta confirmar que el servidor responde. Una pausa manual se conserva.
- Si el teléfono no responde al abrir los borradores, se reintenta la lectura antes de permitir cambios. Si sigue bloqueada, la app muestra **Reintentar borradores** y no borra ni sobrescribe los datos guardados. Una prueba automática abre una base que una pestaña antigua mantiene ocupada, libera el bloqueo y recupera el borrador intacto. Al salir de la página liberamos la conexión local siguiendo la [guía de ciclo de vida del navegador](https://web.dev/articles/bfcache?hl=es-419#close-open-connections-before-the-user-navigates-away).
- El visor acompaña al detalle de la inspección y no necesita descargar un componente separado al abrirse. Una vista ya abierta no se descarta con el corte de red. Si se interrumpe una descarga, se puede continuar con la misma versión, sin solicitar otra generación.
- Pasaron 214 pruebas del frontend. En Chromium se verificaron Wi-Fi sin API, edición y recarga sin señal, rechazo inmediato al superar 500 caracteres, advertencia de metraje al editar, recuperación con Atrás y sincronización de una sola foto. En la base local el PDF ya estaba generado al abrir el visor; administrador e inspector vieron la misma versión a la vez, incluso cuando el servidor devolvía 404 para los archivos JavaScript de esas pestañas. PDF y Word coincidieron con esa versión. El original aprobado no cambió al crear copias.
- Prueba pendiente de cámara física: abre una inspección ficticia con conexión, verifica que cargó, activa el modo avión y entra a **Observaciones → [un ambiente] → Nueva observación → Cámara**. Toma una foto con la aplicación del teléfono, confirma con el ✓, escribe una descripción, elige prioridad y pulsa **Grabar**. Verifica que vuelves al mismo ambiente. Cierra y vuelve a abrir la app sin señal: deben seguir la foto, el texto y la prioridad. Al volver la conexión, la palanca debe recuperarse sola (salvo que se haya pausado manualmente) y debe quedar una sola foto sincronizada. La prueba en Chromium adjunta un archivo al mismo selector, pero no reproduce la confirmación en la app nativa de cámara.

## Validaciones pendientes antes de publicar

1. Completar la prueba en un teléfono físico y medir tiempos de preparación en EasyPanel. Comprobar también la apertura directa desde un enlace: en repeticiones automatizadas, Chromium dejó alguna lectura local pendiente al cambiar de página. La app muestra la recuperación sin borrar datos. La simulación local de archivos antiguos no reemplaza una prueba durante un despliegue real.
2. Revisar el envío de correo en EasyPanel. El registro de producción muestra `EAUTH` con respuesta SMTP `535`; la prueba local de entrega no confirma que las credenciales de producción funcionen.

## Fase 5: revisión de seguridad y fiabilidad

- **Borradores:** abrir la visita no reescribe su borrador. Las escrituras y los borrados verifican la versión local dentro de la misma operación. Si otra pestaña cambió el borrador, queda intacto; quien estaba editando puede usar **Guardar** para poner sus cambios en la cola. No borres el almacenamiento offline para actualizar la app.
- **Informes:** el servidor comprueba que el inspector esté asignado antes de abrir o preparar su informe, y la vista previa no se guarda en cachés compartidas. El visor no acepta contenido ajeno disfrazado de PDF o Word; también valida que la versión coincida. Abrir una vista previa de un PDF ya disponible no ocupa de nuevo la cola. Google Drive sigue siendo opcional: su librería no se carga para arrancar la API ni generar PDF/Word.
- **SMTP:** después de un rechazo de credenciales como `535`, el envío final queda pendiente de intervención, no sigue consumiendo intentos ni cambia el PDF aprobado. Las demás notificaciones conservan sus intentos disponibles y se posponen 30 minutos. Después de corregir `SMTP_USER` y `SMTP_PASSWORD` en las variables privadas de `curielbackend`, comprueba **Entrega del informe → Reintentar envío** con una inspección ficticia. Un `454` o un corte temporal sigue usando los reintentos normales. No pegar credenciales en el chat.
- **Dependencias:** npm no reporta avisos de producción para ninguno de los dos paquetes. En el análisis completo del frontend quedan 16 avisos moderados de herramientas de desarrollo, sin altos ni críticos; no se fuerza un cambio incompatible del generador offline. El análisis completo del backend quedó sin avisos. No confundir el resultado del registro de npm con una auditoría de EasyPanel o de todo el código.
- **Verificación local:** pasaron 217 pruebas del frontend y 223 del backend, más la prueba añadida sobre el último intento de una notificación. En Chrome se recuperó y sincronizó exactamente una foto sin señal; dos cuentas consultaron el mismo PDF/Word. Con un buzón local se simuló el rechazo de credenciales, se comprobó que el trabajador no insistiera y se reintentó con éxito sin alterar el PDF aprobado. Se probó la inicialización de OAuth y Drive v3 sin conectarse a una cuenta de Google real.

Antes del push y despliegue: confirma un respaldo restaurable de la base y del volumen privado de informes y fotos originales; revisa SMTP y rota cualquier secreto que se haya compartido; y ejecuta la prueba de cámara física y entrada por enlace directo. Al desplegar, verifica la revisión activa de backend y frontend por separado y haz la prueba con una visita ficticia. No elimines datos ni reviertas el esquema si hay que volver al despliegue anterior.

## Seguimiento: volver de la cámara del teléfono

- **Cámara del teléfono** es el propio control nativo de captura (`capture="environment"`). Recibe el toque del usuario sin reenviar un clic a otro control y sin visor integrado. **Galería** sigue disponible para adjuntar archivos por separado. El selector, sus opciones y la entrega del archivo dependen del navegador y del sistema operativo.
- Si el navegador deja de estar abierto durante la captura, CURIEL recuerda la visita y el editor por cuenta durante una hora. Al abrir el icono de la app puede volver al editor; desde Inicio o Inspecciones está **Volver a la captura**. Nunca abre la cámara sola. Solo se guarda la ruta y la etapa en el almacenamiento local; los archivos van en el borrador de IndexedDB.
- Probar en el mismo teléfono donde se observó el problema: abrir QA-06, escribir una nota de prueba, tocar **Cámara del teléfono**, confirmar con ✓ y verificar el retorno a la misma observación antes de tocar **Grabar**. Si cierra, reabrir y anotar si dice **la cámara no devolvió el archivo** o **recibió la foto, pero no confirmó el guardado local**. Anotar modelo, versión del sistema y si se entró por Chrome/Safari o por el icono instalado. La prueba de escritorio toca el control real y simula la devolución del archivo, no certifica el traspaso de la cámara física.
