const copyLabel = 'Copia de consulta';
const copySourceNote = (reissue) => reissue.sourceVersion
    ? 'Generada a partir de la versión aprobada. No incluye firmas ni sustituye el informe original.'
    : 'Reconstruida con los datos registrados. No acredita aprobación, firma ni entrega del informe histórico.';

module.exports = { copyLabel, copySourceNote };
