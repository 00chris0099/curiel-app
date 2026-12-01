const { spawn } = require('node:child_process');
const { setTimeout: pause } = require('node:timers/promises');

async function checkStart() {
    if (process.env.NODE_ENV !== 'test') throw new Error('Usa solo el entorno aislado de pruebas');
    const port = Number(process.env.PORT) || 4000;
    const child = spawn(process.execPath, ['src/server.js'], { stdio: 'inherit' });
    let spawnFailure;
    child.once('error', (error) => { spawnFailure = error; });
    try {
        const deadline = Date.now() + 25000;
        while (Date.now() < deadline) {
            if (spawnFailure) throw spawnFailure;
            if (child.exitCode !== null || child.signalCode !== null) {
                throw new Error(`La API no arrancó: ${child.exitCode ?? child.signalCode}`);
            }
            const response = await fetch(`http://127.0.0.1:${port}/api/v1/health`, {
                signal: AbortSignal.timeout(1500)
            }).catch(() => null);
            const status = response?.ok ? await response.json().catch(() => null) : null;
            if (status?.status === 'operational') return;
            await pause(400);
        }
        throw new Error('La API no confirmó un arranque saludable en 25 segundos');
    } finally {
        child.kill('SIGTERM');
    }
}

checkStart().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
