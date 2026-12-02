const logger = require('../utils/logger');
const { AppError } = require('../middlewares/errorHandler');

const FINISHED_TTL = 60 * 60 * 1000;
const RETRY_COOLDOWN = 3000;
const jobKey = (id, version, format, archived) => `${id}:${version}:${format}:${archived === 'reissues' ? 'reissues' : archived ? 'final' : 'preview'}`;

class ReportJobQueue {
    constructor({ concurrency = 2, maxQueue = 24 } = {}) {
        this.jobs = new Map();
        this.waiting = [];
        this.running = 0;
        this.concurrency = concurrency;
        this.maxQueue = maxQueue;
    }

    enqueue(id, version, format, generate, { retry = false, archived = false } = {}) {
        this.prune();
        const key = jobKey(id, version, format, archived);
        const existing = this.jobs.get(key);
        if (existing && !(retry && existing.status === 'failed'
            && Date.now() - Date.parse(existing.completedAt) >= RETRY_COOLDOWN)) return existing;
        if (this.waiting.length >= this.maxQueue) {
            throw new AppError('Hay varios informes en cola. Vuelve a intentar en unos segundos.', 503, 'REPORT_QUEUE_FULL');
        }
        const job = {
            status: 'pending', retries: existing ? existing.retries + 1 : 0,
            result: null, error: null, enqueuedAt: new Date().toISOString(), completedAt: null
        };
        job.done = new Promise((resolve) => this.waiting.push({ job, generate, resolve, id, format }));
        this.jobs.set(key, job);
        setImmediate(() => this.drain());
        return job;
    }

    drain() {
        while (this.running < this.concurrency && this.waiting.length) {
            const entry = this.waiting.shift();
            this.running++;
            void this.process(entry);
        }
    }

    async process({ job, generate, resolve, id, format }) {
        job.status = 'processing';
        try {
            job.result = await generate();
            job.status = 'completed';
        } catch (error) {
            job.status = 'failed';
            job.error = error instanceof AppError ? error.message : 'No se pudo generar el informe. Vuelve a intentar.';
            logger.error('No se pudo preparar el informe', { id, format, error: error.message });
        } finally {
            job.completedAt = new Date().toISOString();
            this.running--;
            resolve(job);
            this.drain();
        }
    }

    getStatus(id, version, format, archived = false) {
        this.prune();
        return this.jobs.get(jobKey(id, version, format, archived)) || null;
    }

    forgetCompleted(id, version, format, archived = false) {
        const key = jobKey(id, version, format, archived);
        if (this.jobs.get(key)?.status === 'completed') this.jobs.delete(key);
    }

    prune() {
        const threshold = Date.now() - FINISHED_TTL;
        for (const [key, job] of this.jobs) {
            if (job.completedAt && Date.parse(job.completedAt) < threshold) this.jobs.delete(key);
        }
    }
}

module.exports = new ReportJobQueue();
module.exports.ReportJobQueue = ReportJobQueue;
