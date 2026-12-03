const sharp = require('sharp');

async function sampleImage(index, { signature = false, webp = false, portrait = false } = {}) {
    const portraitScene = `<svg width="600" height="800" xmlns="http://www.w3.org/2000/svg">
        <rect width="600" height="800" fill="#e8e1d7"/><path d="M0 460l170-142h266l164 142v340H0z" fill="#c8bba7"/>
        <path d="M95 681V96h410v585M300 96v585" fill="none" stroke="#657982" stroke-width="12"/>
        <path d="M107 109h181v355H107zm205 0h181v355H312z" fill="#aebfc7"/>
        <text x="300" y="730" text-anchor="middle" font-size="40" fill="#24385a">Imagen de prueba ${index}</text>
    </svg>`;
    const svg = signature
        ? `<svg width="260" height="100" xmlns="http://www.w3.org/2000/svg"><path d="M12 81q59 -114 93 -38t40 10q32 -45 74 -6l${index} 7" fill="none" stroke="#24385a" stroke-width="4"/></svg>`
        : portrait ? portraitScene
            : `<svg width="800" height="480" xmlns="http://www.w3.org/2000/svg"><rect width="800" height="480" fill="#e2e8f0"/><path d="M110 411V121h580v290M380 121v290M110 300h580" fill="none" stroke="#64748b" stroke-width="15"/><text x="144" y="245" font-size="56" fill="#24385a">Evidencia ${index}</text></svg>`;
    const input = sharp(Buffer.from(svg));
    const bytes = await (webp ? input.webp() : input.png()).toBuffer();
    return `data:image/${webp ? 'webp' : 'png'};base64,${bytes.toString('base64')}`;
}

async function sampleReport(observationCount = 2) {
    const photo = (id, url, fields) => ({ id: `foto-${id}`, url, caption: `Evidencia ${id} del inmueble`, ...fields });
    const observations = Array.from({ length: observationCount }, (_, index) => ({
        id: `obs-${index}`,
        areaId: 'sala',
        title: `Revisión de acabados ${index + 1}`,
        description: 'Hay una fisura visible en el encuentro entre el muro y el vano. Verificar la nivelación y solicitar una revisión al responsable de obra.',
        type: 'acabados', severity: 'media', metricValue: 0, metricUnit: 'mm',
        recommendation: 'Revisar el sellado antes de pintar.',
    }));
    const [building, plan, main, area, evidence, inspector, admin] = await Promise.all([
        sampleImage(1, { portrait: true }), sampleImage(2), sampleImage(3, { portrait: true }), sampleImage(4), sampleImage(5, { webp: true }),
        sampleImage(6, { signature: true }), sampleImage(7, { signature: true }),
    ]);
    return {
        inspection: {
            id: '277869ea-e427-4826-b95d-d5c5ba68bdf1', projectName: 'Edificio Los Cedros', clientName: 'Cliente de prueba',
            scheduledDate: '2026-11-22T16:30:00.000Z', address: 'Av. del Parque 120', state: 'Lima',
            inspectionType: 'Inspección de entrega', inspector: { fullName: 'Teresa García', role: 'arquitecto', capNumber: '12345' },
        },
        metadata: { district: 'Surco', buildingName: 'Los Cedros', apartmentNumber: '804', wallWindowPercent: 0 },
        areas: [{ id: 'sala', name: 'Sala y comedor', calculatedAreaM2: 31.58 }, { id: 'cocina', name: 'Cocina', calculatedAreaM2: 9.12 }],
        observations,
        photos: [
            photo(1, building, { type: 'edificio' }),
            photo(2, plan, { type: 'plano' }),
            photo(3, main, { areaId: 'sala', isMain: true }),
            photo(4, area, { areaId: 'sala' }),
            photo(5, evidence, { observationId: 'obs-0' }),
            photo(6, evidence, { observationId: 'obs-0' }),
        ],
        summary: { metricNotes: 'Medida entre caras terminadas.\nSe revisó el plano entregado.', generalConclusion: 'Revisar sellado y terminar los retoques de pintura.', finalRecommendations: 'Revisar el sellado antes de pintar.' },
        recommendations: { acabados: ['Revisar el sellado antes de pintar.'] },
        inspectorSignature: { signatureUrl: inspector },
        adminSignature: { url: admin },
        generatedAt: '2026-11-22T16:30:00.000Z',
    };
}

async function detailedReportFixture() {
    const { DEPAINSPECT_LAYOUT_ID } = require('../../pdf/inspectionReportTemplateHtml');
    const report = await sampleReport(8);
    report.layoutVersion = DEPAINSPECT_LAYOUT_ID;
    report.inspection.projectName = 'Departamento 804, Los Cedros';
    const severities = ['alta', 'critica', 'media', 'leve', 'media', 'leve', 'media', 'leve'];
    const descriptions = [
        'Las juntas entre los cerámicos presentan aberturas. Se requiere sellarlas con fragua para proteger la zona de ingreso.',
        'Se observa humedad junto a la conexión de agua fría. Revisar la unión del tubo y realizar una prueba de estanqueidad.',
        'El sumidero presenta residuos. Limpiar y renovar el sello de agua.',
        'La superficie presenta fisuras. Resanar y pintar la zona afectada.',
        'Se observan marcas en el encuentro del muro con el cielo raso.',
        'El marco de la puerta presenta una separación en la esquina inferior.',
        'La tapa del registro requiere ajuste para quedar al nivel del piso.',
        'La pintura del dintel presenta falta de uniformidad.',
    ];
    const long = ['Inicio del hallazgo histórico', 'W'.repeat(185), ...Array.from({ length: 43 }, (_, i) =>
        `Punto ${i + 1}: verificamos el borde del vano, la unión de los materiales y la condición de la superficie.`), 'FIN DEL HALLAZGO HISTÓRICO'].join('\n');
    const evidence = await Promise.all(report.observations.map((obs, i) => sampleImage(i + 11, { portrait: i !== 4 })));
    report.photos = [...report.photos.slice(0, 2), ...report.observations.map((obs, i) => ({
        id: `foto-galeria-${i}`, type: 'observacion', url: evidence[i], observationId: obs.id,
        isMain: i === 0, caption: i === 0 ? descriptions[0] : i === 1 ? 'Vista del desnivel junto a la conexión. Nota única de la foto.' : '',
    }))];
    report.observations.forEach((obs, i) => {
        obs.severity = severities[i];
        obs.description = i === 1 ? long : descriptions[i];
        obs.title = i === 1 ? 'Humedad junto a la conexión' : Array.from(obs.description).slice(0, 76).join('');
        obs.recommendation = i === 0 ? 'Revisar el sellado antes de pintar.' : '';
        obs.metricValue = i === 1 ? 3.25 : null;
    });
    report.summary.finalRecommendations += '\nProgramar la revisión de entrega.';
    return report;
}

module.exports = { sampleReport, detailedReportFixture };
