jest.mock('../lib/databases', () => ({ prisma: { inspecciones: {} } }));
jest.mock('../services/inspectionReportService', () => ({ loadSnapshot: jest.fn(), findExport: jest.fn(), queueExport: jest.fn() }));
jest.mock('../services/reportJobQueue', () => ({ forgetCompleted: jest.fn() }));
jest.mock('../utils/logger', () => ({ warn: jest.fn(), error: jest.fn() }));

const { prisma } = require('../lib/databases');
const { processReportPreparations, getReportPreparation, retryReportPreparation } = require('../services/reportPreparation');
const reportService = require('../services/inspectionReportService');

const inspection = { id: 'inspection', status: 'lista_revision' };
const job = { inspectionId: inspection.id, status: 'pending', submissionId: 'submission', nextAttempt: new Date(0), attempts: 0 };
const jobs = { findFirst: jest.fn(), findUnique: jest.fn(), updateMany: jest.fn(), upsert: jest.fn() };
const db = prisma.inspecciones;
const owner = (attempts) => ({ inspectionId: inspection.id, submissionId: job.submissionId, status: 'processing', attempts });

beforeEach(() => {
    jest.resetAllMocks();
    db.inspectionReportPreparation = jobs;
    db.inspection = { findUnique: jest.fn().mockResolvedValue(inspection) };
    jobs.findFirst.mockResolvedValue(job);
    jobs.updateMany.mockResolvedValue({ count: 1 });
    reportService.loadSnapshot.mockResolvedValue({ version: 'latest' });
    reportService.findExport.mockResolvedValue(null);
});

it('reprograma el fallo de generación y finalmente permite reintentar la misma inspección', async () => {
    reportService.queueExport.mockReturnValue({ done: Promise.resolve({ status: 'failed' }) });
    await processReportPreparations();
    expect(jobs.updateMany).toHaveBeenLastCalledWith({ where: owner(1), data: {
        status: 'pending', attempts: 1, nextAttempt: expect.any(Date)
    } });

    jobs.findFirst.mockResolvedValue({ ...job, attempts: 2 });
    await processReportPreparations();
    expect(jobs.updateMany).toHaveBeenLastCalledWith({ where: owner(3), data: {
        status: 'failed', attempts: 3, nextAttempt: expect.any(Date)
    } });

    db.$transaction = (callback) => callback(db);
    db.$queryRaw = jest.fn();
    jobs.findUnique.mockResolvedValue({ ...job, status: 'failed', attempts: 3 });
    await expect(retryReportPreparation(inspection, { userRole: 'admin' })).resolves.toEqual({ status: 'pending' });
    expect(jobs.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: expect.objectContaining({
        status: 'pending', attempts: 0, version: null, submissionId: expect.not.stringMatching(/submission/)
    }) }));
});

it('si la cola está llena, no consume un intento', async () => {
    reportService.queueExport.mockImplementation(() => { throw Object.assign(new Error('full'), { code: 'REPORT_QUEUE_FULL' }); });
    await processReportPreparations();
    expect(jobs.updateMany).toHaveBeenLastCalledWith({ where: owner(1), data: {
        status: 'pending', attempts: 0, nextAttempt: expect.any(Date)
    } });
});

it('no muestra una versión vieja o sin archivo como lista para revisar', async () => {
    jobs.findUnique.mockResolvedValueOnce({ status: 'ready', version: 'old' }).mockResolvedValue({ status: 'ready', version: 'latest' });
    await expect(getReportPreparation(inspection)).resolves.toEqual({ status: 'idle' });
    expect(reportService.findExport).not.toHaveBeenCalled();
    await expect(getReportPreparation(inspection)).resolves.toEqual({ status: 'idle' });
    reportService.findExport.mockResolvedValue({ path: 'fixture.pdf' });
    await expect(getReportPreparation(inspection)).resolves.toEqual({ status: 'ready', version: 'latest' });
});
