const { buildConclusionEvidence, safeProviderInput, parseProviderConclusion } = require('../pdf/inspectionConclusionDraft');
const { writeConclusion } = require('../services/openRouterConclusion');

const evidence = () => buildConclusionEvidence([
    { id: 'private-1', areaId: 'address-random-id', type: 'sanitario', severity: 'media', description: 'El sumidero presenta residuos.' },
    { id: 'private-2', areaId: 'address-random-id', type: 'sanitario', severity: 'media', description: 'El drenaje no opera. Avisar a Ana Ruiz, Calle Privada 42, 987 654 321, ana@example.com.' },
    { id: 'private-3', type: 'electrico', severity: 'critica', description: 'El interruptor no opera.' },
]);
const people = ['Ana Ruiz', null, 'Calle Privada 42'];
const conclusion = 'El inmueble requiere atención inmediata en el interruptor, que no opera. Falta corregir el drenaje y el sumidero.';
const reply = (content, changes) => ({ ok: true, json: async () => ({
    usage: { cost: 0 }, choices: [{ finish_reason: 'stop', message: { content } }], ...changes }) });

test('la IA redacta con las observaciones, sin recibir datos del cliente', async () => {
    const fetcher = jest.fn().mockResolvedValue(reply(JSON.stringify({ conclusion })));
    expect(await writeConclusion(evidence(), 'sk-or-test-only', people, fetcher)).toBe(conclusion);
    const [url, request] = fetcher.mock.calls[0];
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(request.redirect).toBe('error');
    const body = JSON.parse(request.body);
    expect(body).toMatchObject({ model: 'openrouter/free', provider: {
        max_price: { prompt: 0, completion: 0, request: 0 }, data_collection: 'deny',
    } });
    const sent = body.messages[1].content;
    expect(sent).toContain('El sumidero presenta residuos.');
    for (const secret of ['private-2', 'address-random-id', 'Ana', 'Ruiz', 'Privada', '987', 'example.com']) expect(sent).not.toContain(secret);
});

test.each([
    [JSON.stringify({ conclusion }), { usage: { cost: 1 } }],
    [JSON.stringify({ conclusion }), { usage: undefined }],
    [JSON.stringify({ conclusion }), { choices: [{ finish_reason: 'length', message: { content: JSON.stringify({ conclusion }) } }] }],
    ['Texto suelto que no tiene el formato pedido.', {}],
    [JSON.stringify({ conclusion: `${conclusion} El costo es 350.` }), {}],
    [JSON.stringify({ conclusion: `${conclusion} Se recomienda cambiarlo.` }), {}],
    [JSON.stringify({ conclusion: 'Todo bien.' }), {}],
])('rechaza una respuesta sin garantías y no realiza otra solicitud', async (content, changes) => {
    const fetcher = jest.fn().mockResolvedValue(reply(content, changes));
    expect(await writeConclusion(evidence(), 'sk-or-test-only', people, fetcher)).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
});

test('sin observaciones no consulta a la IA', async () => {
    const fetcher = jest.fn();
    const empty = buildConclusionEvidence([]);
    expect(empty.general).toContain('no acredita la conformidad');
    expect(await writeConclusion(empty, 'sk-or-test-only', people, fetcher)).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
    expect(parseProviderConclusion(JSON.stringify({ conclusion }), safeProviderInput(evidence()))).toBe(conclusion);
});
