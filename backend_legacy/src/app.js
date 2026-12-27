if (process.env.NODE_ENV !== 'test') require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const jwt = require('jsonwebtoken');

const config = require('./config');
const routes = require('./routes');
const { errorHandler, notFound } = require('./middlewares/errorHandler');
const logger = require('./utils/logger');
const { sentryErrorHandler } = require('./utils/sentry');
const { httpRequestDuration, httpRequestTotal } = require('./utils/metrics');
const requestId = require('./middlewares/requestId');

const app = express();

app.set('trust proxy', 1);

// Seguridad
app.use(helmet({
    contentSecurityPolicy: false,
}));

// Request ID — genera UUID unico por request para tracing
app.use(requestId);

// CORS — must be before rate limiter so OPTIONS preflight is not blocked
app.use(cors({
    origin: config.server.corsOrigin,
    credentials: true,
    exposedHeaders: ['X-Report-Version', 'Retry-After', 'Content-Disposition']
}));

// Parsing de body
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Compresion
app.use(compression());

// Morgan custom token for request ID
morgan.token('requestId', (req) => req.requestId || '-');
morgan.token('safeUrl', (req) => {
    const url = req.originalUrl || req.url;
    const pathname = url.split('?')[0];
    return /\/(?:auth\/google|public\/final-report)(?:\/|$)/i.test(pathname) ? pathname : url;
});

// Logging
if (config.server.env === 'development') {
    app.use(morgan(':method :safeUrl :status :res[content-length] - :response-time ms [:requestId]'));
} else if (config.server.env !== 'test') {
    app.use(morgan(':method :safeUrl :status :res[content-length] - :response-time ms [:requestId]', {
        stream: logger.stream,
    }));
}

// Rate limiting — por usuario (ID decodificado) o por IP como fallback
const healthPath = `/${config.server.apiVersion}/health`;
const isHealth = req => req.path === healthPath && ['GET', 'HEAD'].includes(req.method);
const healthLimiter = rateLimit({ windowMs: 60_000, max: 90 });
const signedUser = (req) => {
    if (req.signedUser !== undefined) return req.signedUser;
    req.signedUser = null;
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
        try {
            const payload = jwt.verify(authHeader.slice(7), config.jwt.secret, { algorithms: ['HS256'] });
            if (typeof payload.userId === 'string') req.signedUser = payload.userId;
        } catch {
            // Sin sesión válida se limita por IP
        }
    }
    return req.signedUser;
};
// Al volver la señal, una inspección envía decenas de fotos y cambios seguidos.
const signedUserMaxRequests = Math.max(config.rateLimit.maxRequests, 2000);
const limiter = rateLimit({
    windowMs: config.rateLimit.windowMs,
    max: (req) => signedUser(req) ? signedUserMaxRequests : config.rateLimit.maxRequests,
    skip: isHealth,
    keyGenerator: (req) => signedUser(req) ? `user:${signedUser(req)}` : req.ip,
    message: {
        success: false,
        message: 'Demasiadas solicitudes, intenta de nuevo mas tarde'
    }
});
app.use('/api', (req, res, next) => isHealth(req) ? healthLimiter(req, res, next) : next());
app.use('/api', limiter);

// Metrics middleware
app.use((req, res, next) => {
    if (req.path === `/api/${config.server.apiVersion}/metrics`) return next();
    const start = Date.now();
    res.on('finish', () => {
        const duration = (Date.now() - start) / 1000;
        const route = typeof req.route?.path === 'string'
            ? `${req.baseUrl}${req.route.path}`.replace(/\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/ig, ':id')
            : 'unmatched';
        httpRequestDuration.observe({ method: req.method, route, status_code: res.statusCode }, duration);
        httpRequestTotal.inc({ method: req.method, route, status_code: res.statusCode });
    });
    next();
});

// Swagger Documentation
const { specs, swaggerUi } = require('./config/swagger');
app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(specs, {
    customSiteTitle: 'CURIEL API Docs',
    customCss: '.swagger-ui .topbar { display: none }'
}));

app.get('/', (req, res) => {
    res.json({
        success: true,
        message: 'CURIEL API - Sistema de Inspecciones Tecnicas',
        version: '1.0.0',
        docs: '/api/docs',
        health: '/api/v1/health'
    });
});

app.use(`/api/${config.server.apiVersion}`, routes);

// Manejo de errores
app.use(notFound);
app.use(sentryErrorHandler());
app.use(errorHandler);

module.exports = app;
