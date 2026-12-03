const { safeProviderInput, parseProviderSelection } = require('../pdf/inspectionConclusionDraft');

async function selectConclusionHighlights(evidence, key, fetcher = fetch) {
    const projection = safeProviderInput(evidence);
    if (!/^sk-or-[^\s]+$/u.test(key || '') || !projection.length) return null;
    try {
        const reply = await fetcher('https://openrouter.ai/api/v1/chat/completions', {
            method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
            headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: 'openrouter/free', max_tokens: 700, stream: false,
                provider: { max_price: { prompt: 0, completion: 0, request: 0 }, data_collection: 'deny' },
                usage: { include: true },
                messages: [
                    { role: 'system', content: 'Elige una referencia técnica representativa por bloque. Devuelve solo un arreglo JSON de referencias, por ejemplo ["H2","H4"]. No redactes hechos, recomendaciones, estados ni datos nuevos.' },
                    { role: 'user', content: JSON.stringify(projection) },
                ],
            }),
        });
        if (!reply.ok) { await reply.body?.cancel(); return null; }
        const data = await reply.json();
        if (data.error || data.usage?.cost !== 0 || data.choices?.[0]?.finish_reason !== 'stop') return null;
        return parseProviderSelection(data.choices[0].message?.content, evidence);
    } catch {
        return null;
    }
}

module.exports = { selectConclusionHighlights };
