// Compatibilidad con instalaciones que llamaban directamente a este script.
require('./migrate-all').migrate().catch(error => {
    console.error('[migrate] No se aplicaron cambios:', error.code || error.message);
    process.exitCode = 1;
});
