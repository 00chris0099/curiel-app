# API CURIEL

Backend Express con Prisma y una base PostgreSQL unificada. Usa Node.js 24 LTS. Configura `.env.example`, genera el cliente con `npx prisma generate`, aplica `npm run migrate:all` y después `npm run seed:auth`. El Dockerfile ejecuta ambos pasos al arrancar. Consulta [la guía de EasyPanel](../DEPLOY_EASYPANEL.md) para los permisos, el volumen, SMTP y copias de seguridad. Para pruebas usa exclusivamente una base local desechable `*_test`.
