const { runConclusionTest } = require('../../scripts/test-openrouter-conclusion');

const sampleResponse = (id) => ({
    ok: true, json: async () => ({ usage: { cost: 0 }, choices: [{ message: { content: JSON.stringify({ detalle_menor: id }) } }] }),
});

test('solicita un modelo gratuito y solo imprime hechos registrados', async () => {
    const fetcher = jest.fn().mockResolvedValue(sampleResponse('A2'));
    const result = await runConclusionTest('sk-or-prueba-ficticia', fetcher);
    const [url, request] = fetcher.mock.calls[0];
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(request.redirect).toBe('error');
    expect(JSON.parse(request.body)).toMatchObject({
        model: 'openrouter/free', provider: { max_price: { prompt: 0, completion: 0, request: 0 } },
    });
    expect(result.conclusion).toContain('marca superficial en el zócalo de la sala');
    expect(result.conclusion.indexOf('Prioritario:')).toBeLessThan(result.conclusion.indexOf('A corregir:'));
});

test('desecha referencias inventadas y no cambia a una alternativa de pago', async () => {
    const invalid = jest.fn().mockResolvedValue(sampleResponse('NO-EXISTE'));
    expect(await runConclusionTest('sk-or-prueba-ficticia', invalid)).toMatchObject({ source: 'Local (respuesta de IA no válida)' });
    const unavailable = jest.fn().mockResolvedValue({ ok: false, status: 429 });
    await expect(runConclusionTest('sk-or-prueba-ficticia', unavailable)).rejects.toThrow('HTTP 429');
    expect(unavailable).toHaveBeenCalledTimes(1);
});
