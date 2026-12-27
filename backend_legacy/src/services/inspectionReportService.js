const fs = require('fs');
const { createHash } = require('crypto');
const config = require('../config');
const logger = require('../utils/logger');
const { prisma } = require('../lib/databases');
const { AppError } = require('../middlewares/errorHandler');
const { buildInspectionReportHtml, buildReportModel, usesLegacyLayout, usesCorporateArchive, HTML_LAYOUT_ID, DEPAINSPECT_LAYOUT_ID, isDepaInspectLayout, TUDEPACHECK_LAYOUT_ID, escapeHtml } = require('../pdf/inspectionReportTemplate');
const { corporatePrintOptions } = require('../pdf/historical/inspectionReportLayoutA4');
const { loadReportMedia } = require('../pdf/reportMedia');
const { buildConclusionEvidence, conclusionHighlights, isComputedMetricObservation } = require('../pdf/inspectionConclusionDraft');
const { automaticMetricNote, calculateWallMeasurement, countsTowardArea, declaredSquareMeters, isWallArea } = require('../utils/wallMeasurements');
const adminSignatureService = require('./adminSignatureService');
const adminSettingsService = require('./adminSettingsService');
const reportJobQueue = require('./reportJobQueue');
const reportFileCache = require('./reportFileCache');

// Incrementar al cambiar las plantillas o el contrato visual.
const REPORT_TEMPLATE_VERSION = '4.0.0';
const mediaInFlight = new Map();

function versionReport(report) {
    const { generatedAt: _generatedAt, ...content } = report;
    return createHash('sha256').update(JSON.stringify([REPORT_TEMPLATE_VERSION, content])).digest('hex');
}

const exportStorageScope = (snapshot) => snapshot.reissued ? 'reissues' : snapshot.archived;

function snapshotMedia(version, report) {
    let pending = mediaInFlight.get(version);
    if (!pending) {
        pending = loadReportMedia(report, buildReportModel(report)).finally(() => mediaInFlight.delete(version));
        mediaInFlight.set(version, pending);
    }
    return pending;
}

const severityOrder = {
    critica: 0,
    alta: 1,
    media: 2,
    leve: 3
};

const areaPriority = [
    'BALCÓN',
    'SALA Y COMEDOR',
    'KITCHENETTE',
    'CENTRO DE LAVADO',
    'DORMITORIO PRINCIPAL',
    'BAÑO PRINCIPAL',
    'PASADIZO',
    'MUROS Y VANOS',
    'DEPÓSITO Y ALMACÉN',
    // Compatibilidad con nombres anteriores en minúscula
    'Entrada',
    'Sala',
    'Comedor',
    'Balcón',
    'Estudio',
    'Dormitorio secundario',
    'Baño 2',
    'Centro de lavado',
    'Muros y vanos'
];

const defaultExecutablePath =
    process.env.PUPPETEER_EXECUTABLE_PATH ||
    process.env.CHROME_BIN ||
    '/usr/bin/chromium';

// Reutilizar el navegador entre generaciones evita el costo de lanzar Chromium por cada informe.
let sharedBrowser = null;
let sharedBrowserPromise = null;

async function getSharedBrowser(executablePath) {
    if (sharedBrowser && sharedBrowser.connected) {
        return sharedBrowser;
    }
    if (sharedBrowserPromise) {
        return sharedBrowserPromise;
    }
    sharedBrowserPromise = import('puppeteer').then(puppeteer => puppeteer.launch({
        executablePath,
        headless: true,
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-gpu',
            '--font-render-hinting=medium'
        ]
    }))
        .then((browser) => {
            sharedBrowser = browser;
            sharedBrowserPromise = null;
            browser.on('disconnected', () => {
                sharedBrowser = null;
            });
            return browser;
        })
        .catch((error) => {
            sharedBrowserPromise = null;
            throw error;
        });
    return sharedBrowserPromise;
}

async function closeSharedBrowser() {
    if (sharedBrowser && sharedBrowser.connected) {
        try {
            await sharedBrowser.close();
        } catch (error) {
            logger.warn('Error cerrando navegador compartido', { error: error.message });
        }
    }
    sharedBrowser = null;
    sharedBrowserPromise = null;
}

class InspectionReportService {
    buildReissueSnapshot(source) {
        const sourceVersion = source.archived ? source.version : null;
        const report = {
            ...source.report,
            layoutVersion: source.report.layoutVersion === TUDEPACHECK_LAYOUT_ID ? TUDEPACHECK_LAYOUT_ID : DEPAINSPECT_LAYOUT_ID,
            inspectorSignature: null,
            adminSignature: null,
            reissue: { sourceVersion }
        };
        return { report, version: versionReport(report), reissued: true };
    }

    async loadSnapshot(inspection, tx) {
        const db = tx || prisma.inspecciones;
        if (!tx && inspection.status === 'finalizada') {
            const archived = await db.finalInspectionReport.findUnique({ where: { inspectionId: inspection.id } });
            if (archived) return { report: archived.snapshot, version: archived.version, archived: true };
        }
        const inspectionId = inspection.id;
        const [areas, observations, photos, summary, signatures, adminSignature, contact, inspector] = await Promise.all([
            db.inspectionArea.findMany({
                where: { inspectionId },
                orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }]
            }),
            db.inspectionObservation.findMany({
                where: { inspectionId },
                orderBy: [{ areaId: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }]
            }),
            db.photo.findMany({
                where: { inspectionId },
                orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
            }),
            db.inspectionSummary.findUnique({
                where: { inspectionId }
            }),
            db.signature.findMany({
                where: { inspectionId },
                orderBy: [{ createdAt: 'desc' }, { id: 'asc' }]
            }),
            adminSignatureService.getSignature(db, Boolean(tx)),
            adminSettingsService.getReportContact(db, Boolean(tx)),
            inspection.inspectorId ? db.user.findUnique({
                where: { id: inspection.inspectorId },
                select: { fullName: true, roles: { select: { role: { select: { name: true } } } } }
            }) : null,
        ]);

        const metadata = this._parseInspectionMetadata(inspection.notes);
        const sortedAreas = this._sortAreas(areas.map(a => ({ ...a })));
        const areaOrder = new Map(sortedAreas.map((area, index) => [area.id, index]));
        const sortedObservations = observations
            .map(obs => ({ ...obs }))
            .sort((left, right) => {
                const leftArea = areaOrder.get(left.areaId) ?? sortedAreas.length;
                const rightArea = areaOrder.get(right.areaId) ?? sortedAreas.length;
                if (leftArea !== rightArea) return leftArea - rightArea;
                return (severityOrder[left.severity] ?? 99) - (severityOrder[right.severity] ?? 99);
            });

        const inspectorSignature = signatures.find(s => s.signatureType === 'inspector');
        const evidence = ['lista_revision', 'finalizada'].includes(inspection.status) ? buildConclusionEvidence(sortedObservations) : null;
        const reviewed = evidence ? await db.inspectionConclusionDraft.findUnique({
            where: { inspectionId_sourceVersion: { inspectionId, sourceVersion: evidence.sourceVersion } },
        }) : null;
        const highlights = reviewed?.approvedAt ? conclusionHighlights(evidence, reviewed.selection) : [];
        // Closed inspections without an archive keep the content they were approved with.
        const automaticMetrics = Boolean(tx) || !['finalizada', 'cancelada'].includes(inspection.status);
        const reportObservations = automaticMetrics
            ? sortedObservations.filter(item => !isComputedMetricObservation(item)) : sortedObservations;
        const metricNotes = automaticMetrics && !summary?.metricNotes?.trim()
            ? automaticMetricNote(calculateWallMeasurement(declaredSquareMeters(inspection.notes), sortedAreas)) || null
            : summary?.metricNotes;
        const roleNames = inspector?.roles.map(({ role }) => role.name) || [];
        const report = {
            inspection: {
                id: inspectionId, projectName: inspection.projectName, clientName: inspection.clientName,
                address: inspection.address, state: inspection.state, city: inspection.city, scheduledDate: inspection.scheduledDate,
                inspectionType: inspection.inspectionType,
                inspector: inspector && {
                    fullName: inspector.fullName,
                    role: roleNames.includes('arquitecto') ? 'arquitecto' : 'inspector',
                },
            },
            metadata,
            areas: sortedAreas.map(({ id, name, category, calculatedAreaM2 }) => ({ id, name, calculatedAreaM2,
                ...(automaticMetrics && !isWallArea(name) && !countsTowardArea({ name, category }) ? { outsideDeclared: true } : {}) })),
            observations: reportObservations.map(({ id, areaId, title, description, severity, type, recommendation, metricValue, metricUnit }) =>
                ({ id, areaId, title, description, severity, type, recommendation, metricValue, metricUnit })),
            photos: photos.map(({ id, url, type, areaId, observationId, caption, isMain, createdAt }) =>
                ({ id, url, type, areaId, observationId, caption, isMain, createdAt })),
            summary: summary ? {
                // Until someone writes it, the preview shows the summary of what was observed.
                generalConclusion: automaticMetrics && !summary.generalConclusion?.trim()
                    ? buildConclusionEvidence(sortedObservations).general : summary.generalConclusion,
                metricNotes,
                finalRecommendations: summary.finalRecommendations,
                totalAreaM2: summary.totalAreaM2 == null ? null : Number(summary.totalAreaM2),
            } : null,
            recommendations: this._buildRecommendationGroups(reportObservations, summary),
            conclusionPolicy: 'observed-v1',
            ...(automaticMetrics ? { metricPolicy: 'automatic-v1' } : {}),
            ...(highlights.length ? { conclusionHighlights: highlights } : {}),
            inspectorSignature: inspectorSignature ? { signatureUrl: inspectorSignature.signatureUrl } : null,
            adminSignature,
            companyTagline: config.pdf.companyTagline,
            contact,
            layoutVersion: TUDEPACHECK_LAYOUT_ID,
            generatedAt: inspection.createdAt || inspection.scheduledDate
        };
        return { report, version: versionReport(report) };
    }

    async getExportScope(inspection, requested) {
        if (!requested) return this.loadSnapshot(inspection);
        if (inspection.status === 'finalizada') {
            const record = await prisma.inspecciones.finalInspectionReport.findUnique({
                where: { inspectionId: inspection.id }, select: { version: true },
            });
            if (record && record.version !== requested) {
                throw new AppError('La inspección cambió. Actualiza la vista previa para descargar la última versión.', 409, 'REPORT_VERSION_CHANGED');
            }
            return { version: requested, archived: Boolean(record) };
        }
        // A draft is checked against the latest inspection at download time.
        // Polling its job should not reload every observation and photo.
        return { version: requested, archived: false };
    }

    async findExport(snapshot, format) {
        const { version, report } = snapshot;
        const file = await reportFileCache.find(report.inspection.id, version, format, exportStorageScope(snapshot));
        return file ? { path: file, filename: this._exportFileName(snapshot, format) } : null;
    }

    _exportFileName(snapshot, format) {
        const name = this._buildFileName(snapshot.report.inspection, format);
        return snapshot.reissued ? `copia-depainspect-${snapshot.version.slice(0, 8)}-${name}` : name;
    }

    queueExport(snapshot, format, options) {
        const { version, report, archived } = snapshot;
        const storageScope = exportStorageScope(snapshot);
        return reportJobQueue.enqueue(report.inspection.id, version, format, async () => {
            const filename = this._exportFileName(snapshot, format);
            const cached = await this.findExport(snapshot, format);
            if (cached) return cached;
            if (archived && (report.layoutVersion === HTML_LAYOUT_ID || report.layoutVersion === TUDEPACHECK_LAYOUT_ID || isDepaInspectLayout(report.layoutVersion))) {
                const finalFile = await reportFileCache.archiveFromCache(report.inspection.id, version, format);
                if (finalFile) return { filename, path: finalFile };
            }
            const media = await snapshotMedia(version, report);
            const buffer = format === 'docx'
                ? await require('../pdf/inspectionReportDocx').buildInspectionReportDocx(report, media)
                : await this._renderPdf(report, media, { archived });
            const path = await reportFileCache.save(report.inspection.id, version, format, buffer, storageScope);
            return { filename, path };
        }, { ...options, archived: storageScope });
    }

    async _renderPdf(report, media, { archived = false } = {}) {
        const html = buildInspectionReportHtml(report, { media, archived });
        const legacyLayout = usesLegacyLayout(report, archived);
        const corporateArchive = usesCorporateArchive(report, archived);
        const oldLayout = legacyLayout || corporateArchive;
        const logo = oldLayout && media.get(buildReportModel(report).logoSrc);
        const logoSrc = logo && `data:image/${logo.type === 'jpg' ? 'jpeg' : 'png'};base64,${logo.data.toString('base64')}`;

        const executablePath = this._resolveExecutablePath();
        let page = null;

        try {
            logger.info('Using Chromium executable', { path: executablePath });

            const browser = await getSharedBrowser(executablePath);

            page = await browser.newPage();
            await page.setViewport({ width: 1240, height: 1754, deviceScaleFactor: 1.5 });
            page.setDefaultNavigationTimeout(60000);
            page.setDefaultTimeout(60000);
            await page.setOfflineMode(true);
            await page.setContent(html, { waitUntil: 'load', timeout: 30000 });
            await page.evaluate(async () => {
                /* eslint-disable no-undef */
                await Promise.all(Array.from(document.images, (image) => image.decode()));
                await document.fonts.ready;
                /* eslint-enable no-undef */
            });

            const pdfBinary = await page.pdf({
                format: 'A4',
                timeout: 60000,
                printBackground: true,
                preferCSSPageSize: true,
                displayHeaderFooter: oldLayout,
                ...(legacyLayout ? {
                    headerTemplate: `
                    <div style="width:100%; margin:0 18mm; padding:0 0 7px; display:flex; align-items:center; justify-content:space-between; border-bottom:2px solid #24385a; color:#374151; font:9pt Arial,sans-serif;">
                        ${logoSrc ? `<img src="${logoSrc}" alt="CURIEL" style="max-width:144px; height:40px; object-fit:contain;" />` : '<strong>CURIEL</strong>'}
                        <span>Protegemos la inversión de tu departamento</span>
                    </div>
                `,
                footerTemplate: `
                    <div style="width:100%; margin:0 18mm; padding:7px 0 0; display:flex; justify-content:space-between; border-top:1px solid #24385a; color:#374151; font:8pt Arial,sans-serif;">
                        <span>983 893 067 &nbsp; · &nbsp; info@tudepacheck.com</span>
                        <span>Página <span class="pageNumber"></span> de <span class="totalPages"></span></span>
                    </div>
                `,
                    margin: { top: '76px', bottom: '58px', left: '0', right: '0' }
                } : corporateArchive ? corporatePrintOptions(
                    logoSrc ? `<img src="${logoSrc}" alt="CURIEL" style="max-width:40mm; height:11mm; object-fit:contain;" />` : '',
                    escapeHtml(report.companyTagline || config.pdf.companyTagline)
                ) : { margin: { top: 0, bottom: 0, left: 0, right: 0 } })
            });

            const pdfBuffer = Buffer.from(pdfBinary);

            logger.info('PDF generado', { bufferSize: pdfBuffer.length, header: pdfBuffer.subarray(0, 4).toString() });

            if (!pdfBuffer || !Buffer.isBuffer(pdfBuffer) || pdfBuffer.length < 1000) {
                throw new AppError('El PDF generado es inválido o está incompleto', 500, 'INVALID_PDF_BUFFER');
            }

            if (pdfBuffer.subarray(0, 4).toString() !== '%PDF') {
                throw new AppError('El archivo generado no es un PDF válido', 500, 'INVALID_PDF_HEADER');
            }

            return pdfBuffer;
        } catch (error) {
            logger.error('PUPPETEER_REPORT_ERROR', {
                message: error?.message,
                stack: error?.stack
            });

            // Si el navegador compartido falló, forzar su recreación en el próximo intento.
            if (sharedBrowser && !sharedBrowser.connected) {
                sharedBrowser = null;
            }

            throw new AppError(
                'No se pudo generar el PDF de la inspección',
                500,
                'PUPPETEER_REPORT_ERROR'
            );
        } finally {
            if (page) {
                await page.close().catch(() => {});
            }
        }
    }

    _resolveExecutablePath() {
        const candidates = [
            process.env.PUPPETEER_EXECUTABLE_PATH,
            process.env.CHROME_BIN,
            config.pdf.executablePath,
            '/usr/bin/chromium',
            '/usr/bin/chromium-browser',
            '/usr/bin/google-chrome-stable',
            ...(process.platform === 'win32' ? [
                'C:/Program Files/Google/Chrome/Application/chrome.exe',
                'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
            ] : [])
        ].filter(Boolean);

        const existingPath = candidates.find(candidate => fs.existsSync(candidate));
        return existingPath || defaultExecutablePath;
    }

    _parseInspectionMetadata(notes) {
        if (!notes) return {};

        const match = notes.match(/\[department-inspection-meta\]\n([\s\S]*?)\n\[\/department-inspection-meta\]/);
        if (!match) return {};

        try {
            const parsed = JSON.parse(match[1]);
            return parsed && !Array.isArray(parsed) && typeof parsed === 'object' ? parsed : {};
        } catch (error) {
            return {};
        }
    }

    _sortAreas(areas) {
        const normalizedPriority = (name) => areaPriority.findIndex((p) => p.toUpperCase() === String(name || '').trim().toUpperCase());

        return [...areas].sort((left, right) => {
            const leftPriority = normalizedPriority(left.name);
            const rightPriority = normalizedPriority(right.name);

            if (leftPriority !== -1 || rightPriority !== -1) {
                return (leftPriority === -1 ? 999 : leftPriority) - (rightPriority === -1 ? 999 : rightPriority);
            }

            return (left.sortOrder ?? 999) - (right.sortOrder ?? 999);
        });
    }

    _buildRecommendationGroups(observations, summary) {
        const groups = {
            pintura: [],
            estructura: [],
            instalaciones: [],
            acabados: []
        };

        const seen = new Set();

        const pushRecommendation = (group, text) => {
            if (!text || seen.has(text)) return;
            seen.add(text);
            groups[group].push(text);
        };

        const classifyByType = (type) => {
            const map = {
                estructura: 'estructura',
                sanitario: 'instalaciones',
                electrico: 'instalaciones',
                acabados: 'acabados',
                carpinteria: 'acabados',
                pintura: 'pintura'
            };
            return map[type] || null;
        };

        const classifyByKeywords = (text) => {
            if (/fisura|grieta|agriet|rajad|colaps|desnivel|asent|hundim|deformac| estructural/.test(text)) return 'estructura';
            if (/humedad|filtraci|inund|goter|sanitari|desag[uü]|tuberi|v[aá]lvula|cloaca|sumidero|agua/.test(text)) return 'instalaciones';
            if (/el[eé]ctric|cable|cortocircuito|poder|tomacorriente|luminari|interruptor|breaker|fusible/.test(text)) return 'instalaciones';
            if (/pintura|vetada|mancha|descascar|peeling|oxid|corrosi|color|repint|imprim/.test(text)) return 'pintura';
            if (/puerta|ventana|cierre|bisagra|cerrad|cristal|vidrio|persiana|cortina|carpinter|madera/.test(text)) return 'acabados';
            if (/piso|azulejo|cer[aá]mic|porcelanat|baldosa| alfombra|laminado|ENCHAP|revestim/.test(text)) return 'acabados';
            if (/pared|tabique|friso|cielo|techo|losa/.test(text)) return 'estructura';
            return null;
        };

        const getSeverityRecommendation = (severity, group) => {
            const severityMap = {
                critica: {
                    estructura: 'Se requiere evaluación estructural inmediata por profesional especializado. No habitar until verificar la integridad del elemento afectado.',
                    instalaciones: 'Interrumpir el uso de la instalación afectada hasta su reparación completa. Solicitar revisión profesional urgente.',
                    pintura: 'Evaluar el daño subyacente antes de proceder con repintado. Si afecta la impermeabilización, escalar a equipo especializado.',
                    acabados: 'Reemplazar el elemento dañado. No es posible reparación parcial por el nivel de deterioro.'
                },
                alta: {
                    estructura: 'Resanar y sellar grietas, evaluar continuidad del daño y monitorear posibles propagaciones. Documentar con fotografías periódicas.',
                    instalaciones: 'Identificar el origen del problema, ejecutar reparación por técnico calificado y verificar funcionamiento post-reparación.',
                    pintura: 'Preparar superficie, corregir la causa subyacente (humedad, filtración) y aplicar sistema de pintura compatible.',
                    acabados: 'Ajustar, nivelar o reemplazar piezas dañadas. Verificar alineación y funcionamiento de mecanismos.'
                },
                media: {
                    estructura: ' Registrar y monitorear. Programar reparación en próxima etapa de mantenimiento si la tendencia se mantiene.',
                    instalaciones: 'Programar reparación y verificar que no exista daño colateral. Mantener vigilancia durante período de observación.',
                    pintura: 'Programar reaplicación de acabado en próxima etapa de mantenimiento. Verificar que la causa original esté controlada.',
                    acabados: 'Programar ajuste o reemplazo en próxima etapa de mantenimiento. Documentar estado actual.'
                },
                leve: {
                    estructura: 'Observar y registrar. Incluir en plan de mantenimiento preventivo.',
                    instalaciones: 'Verificar funcionamiento y programar mantenimiento preventivo. Documentar para seguimiento.',
                    pintura: 'Incluir en plan de retoque de mantenimiento. No requiere intervención inmediata.',
                    acabados: 'Incluir en plan de mantenimiento estético. No afecta funcionalidad.'
                }
            };
            return severityMap[severity]?.[group] || null;
        };

        observations.forEach((obs) => {
            const text = `${obs.title || ''} ${obs.description || ''}`.toLowerCase();
            const userRec = obs.recommendation;

            let group = classifyByType(obs.type);
            if (!group) group = classifyByKeywords(text);
            if (!group) {
                if (userRec) group = 'acabados';
                else return;
            }

            const severityRec = getSeverityRecommendation(obs.severity, group);
            const recommendation = userRec || severityRec;

            if (recommendation) {
                pushRecommendation(group, recommendation);
            }
        });

        if (summary?.finalRecommendations) {
            const lines = summary.finalRecommendations
                .split(/\n+/)
                .map(line => line.trim())
                .filter(Boolean);

            lines.forEach((line) => {
                const normalized = line.toLowerCase();
                let group = 'acabados';
                if (/pint|repint|color|acabado de superficie/.test(normalized)) group = 'pintura';
                else if (/estruc|fisura|grieta|pared|techo|losa|asent/.test(normalized)) group = 'estructura';
                else if (/el[eé]ct|electr|sanit|humedad|tuberi|agua|desag/.test(normalized)) group = 'instalaciones';

                pushRecommendation(group, line);
            });
        }

        return groups;
    }

    _buildFileName(inspection, format) {
        const base = `${inspection.projectName || 'informe'}-${inspection.clientName || 'cliente'}`
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 80);

        return `informe-inspeccion-${base || inspection.id}.${format}`;
    }
}

module.exports = new InspectionReportService();
module.exports.versionReport = versionReport;
module.exports.closeSharedBrowser = closeSharedBrowser;
