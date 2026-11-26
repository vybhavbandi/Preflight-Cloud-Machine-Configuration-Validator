import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_META, LIMITS, PATHS, SERVER_CONFIG } from './config.js';
import { createApiRouter } from './routes/api.js';
import { getButaneStatus } from './validators/schema/butaneValidator.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: LIMITS.maxConfigBytes + 64 * 1024 }));

  // Basic security headers for local DevOps tooling
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    next();
  });

  app.use('/api', createApiRouter());
  app.use(express.static(PATHS.frontendDir));

  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) {
      return res.status(404).json({ error: `API route not found: ${req.path}` });
    }
    return res.sendFile(path.join(PATHS.frontendDir, 'index.html'), (err) => {
      if (err) next(err);
    });
  });

  app.use((err, _req, res, _next) => {
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({
        success: false,
        error: `Payload exceeds maximum allowed limit (${LIMITS.maxConfigBytes} bytes).`,
      });
    }
    console.error('[server-error]', err?.message || err);
    return res.status(500).json({
      success: false,
      error: 'Internal server error during validation request.',
    });
  });

  return app;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const app = createApp();
  app.listen(SERVER_CONFIG.port, SERVER_CONFIG.host, async () => {
    const butane = await getButaneStatus();
    console.log(`\n${APP_META.productName} — ${APP_META.tagline}`);
    console.log(`Server listening on http://${SERVER_CONFIG.host}:${SERVER_CONFIG.port}`);
    console.log(
      butane.available
        ? `Butane toolchain: ${butane.version} (${butane.binaryPath})`
        : `Butane toolchain: UNAVAILABLE (${butane.error})`
    );
  });
}
