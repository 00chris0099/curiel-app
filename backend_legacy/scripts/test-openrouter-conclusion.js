const path = require('node:path');
const os = require('node:os');

const secretFile = () => process.platform === 'win32'
    ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'CURIEL', 'openrouter.env')
    : path.join(os.homedir(), '.config', 'curiel', 'openrouter.env');

// This smoke test never reads an inspection, a database, photos, or customer data.
const findings = Object.freeze([
    { id: 'E1', priority: 'grave', fact: 'El tomacorriente del pasadizo no entregó energía durante la prueba.', action: 'Solicitar revisión del circuito por personal calificado.' },
    { id: 'S1', priority: 'media', fact: 'El sumidero del centro de lavado presenta residuos visibles.', action: 'Retirar los residuos y comprobar el drenaje.' },
    { id: 'A1', priority: 'baja', fact: 'Se observaron marcas de pintura en el marco del dormitorio.', action: 'Limpiar y retocar el acabado.' },
    { id: 'A2', priority: 'baja', fact: 'Se observó una marca superficial en el zócalo de la sala.', action: 'Limpiar el zócalo y revisar el acabado.' },
]);
const rank = { grave: 0, media: 1, baja: 2 };
const priorityLabel = { grave: 'Prioritario', media: 'A corregir', baja: 'Detalle menor' };
const defaultOrder = () => findings.slice(0, 3).map(({ id }) => id);

// The model chooses IDs, not final prose. All facts, actions and priorities shown
// below come verbatim from the supplied records, never from a completion.
function readOrder(content) {
    if (typeof content !== 'string') return null;
    const text = content.trim().replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/iu, '$1');
    let id = text;
    try {
        const value = JSON.parse(text);
        if (typeof value === 'string') id = value;
        else if (value && Object.keys(value).length === 1) id = value.detalle_menor;
    } catch { /* Plain IDs are allowed. */ }
    if (!findings.some(item => item.priority === 'baja' && item.id === id)) return null;
    return [...findings.filter(item => item.priority !== 'baja').map(item => item.id), id];
}

function renderConclusion(ids) {
    const identified = ids.map(id => findings.find(item => item.id === id))
        .sort((left, right) => rank[left.priority] - rank[right.priority]);
    return ['Conclusión general',
        'Esta conclusión se limita a lo observado durante la inspección de prueba.',
        ...identified.map(({ priority, fact, action }) => `${priorityLabel[priority]}: ${fact} ${action}`)
    ].join('\n\n');
}

async function runConclusionTest(key, fetcher = fetch) {
    if (!/^sk-or-[^\s]+$/u.test(key ?? '')) throw new Error(`Configura OPENROUTER_API_KEY en ${secretFile()}.`);
    let response;
    try {
        response = await fetcher('https://openrouter.ai/api/v1/chat/completions', {
            method: 'POST',
            headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
            redirect: 'error',
            signal: AbortSignal.timeout(30_000),
            body: JSON.stringify({
                model: 'openrouter/free',
                provider: { max_price: { prompt: 0, completion: 0, request: 0 }, data_collection: 'deny' },
                max_tokens: 900,
                messages: [
                    { role: 'system', content: 'Selecciona el detalle menor más útil para una conclusión técnica. Responde únicamente A1 o A2. No escribas nada más.' },
                    { role: 'user', content: JSON.stringify(findings) },
                ],
            }),
        });
    } catch { throw new Error('No se pudo contactar a OpenRouter. No se reintentó ni se usó un modelo de pago.'); }
    if (!response.ok) throw new Error(`OpenRouter respondió HTTP ${response.status}. No hubo reintento ni alternativa de pago.`);
    const data = await response.json().catch(() => null);
    if (!data || data.error) throw new Error('OpenRouter no devolvió una conclusión verificable.');
    if (Number(data.usage?.cost ?? 0) > 0) throw new Error('OpenRouter indicó un costo no nulo. Prueba detenida.');
    const choice = data.choices?.[0];
    const content = choice?.message?.content;
    const order = readOrder(content);
    const finish = ['stop', 'length', 'content_filter', 'error', 'tool_calls'].includes(choice?.finish_reason) ? choice.finish_reason : 'no indicado';
    return { source: order ? 'OpenRouter (selección validada)' : 'Local (respuesta de IA no válida)',
        conclusion: renderConclusion(order ?? defaultOrder()),
        diagnostic: { finish, contentType: Array.isArray(content) ? 'array' : typeof content,
            contentLength: typeof content === 'string' ? content.length : 0, reportedCostZero: data.usage?.cost === 0 } };
}

if (require.main === module) {
    (async () => {
        if (process.argv.includes('--dry-run')) {
            console.log('Prueba local, sin solicitudes externas.\n\n' + renderConclusion(defaultOrder()));
            return;
        }
        if (!process.env.OPENROUTER_API_KEY) {
            try { process.loadEnvFile(secretFile()); }
            catch { /* The command below provides the actionable error, not file contents. */ }
        }
        if (process.argv.includes('--integration')) {
            const key = process.env.OPENROUTER_API_KEY;
            if (!/^sk-or-[^\s]+$/u.test(key ?? '')) throw new Error(`Configura OPENROUTER_API_KEY en ${secretFile()}.`);
            const { buildConclusionEvidence } = require('../src/pdf/inspectionConclusionDraft');
            const { writeConclusion } = require('../src/services/openRouterConclusion');
            const evidence = buildConclusionEvidence(findings.map(item => ({
                id: item.id, description: item.fact, recommendation: item.action, type: { E: 'electrico', S: 'sanitario', A: 'acabados' }[item.id[0]],
                severity: { grave: 'alta', media: 'media', baja: 'leve' }[item.priority],
            })));
            let status;
            let networkError;
            const result = await writeConclusion(evidence, key, [], async (url, init) => {
                try {
                    const response = await fetch(url, init);
                    status = response.status;
                    return response;
                } catch (error) {
                    networkError = error.name === 'TimeoutError' ? 'tiempo agotado' : 'conexión fallida';
                    throw error;
                }
            });
            console.log(result ? 'Integración: conclusión válida con costo cero confirmado por OpenRouter.\n\n' + result
                : 'Integración: sin respuesta gratuita verificable; se usa el resumen local sin reintentos.');
            if (process.argv.includes('--diagnostic')) console.log(status ? `Respuesta HTTP ${status}` : networkError || 'No se envió la solicitud.');
            return;
        }
        const result = await runConclusionTest(process.env.OPENROUTER_API_KEY);
        if (process.argv.includes('--diagnostic')) console.log(result.diagnostic);
        console.log(result.source + '\n\n' + result.conclusion);
    })().catch(error => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { runConclusionTest };
