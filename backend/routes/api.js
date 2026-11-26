import express from 'express';
import { APP_META, LIMITS, PINNED_TOOLCHAIN } from '../config.js';
import { SEMANTIC_RULES_CATALOG } from '../../src/validators/semanticValidator.js';
import { getButaneStatus } from '../validators/schema/butaneValidator.js';
import { runValidationPipeline } from '../services/pipelineService.js';
import {
  clearValidationHistory,
  getValidationHistory,
  recordValidationResult,
} from '../services/historyService.js';
import { SAMPLE_CONFIGURATIONS } from '../services/samplesService.js';
import { loadTestManifest, runFixtureTestSuite } from '../services/testRunnerService.js';
import { sanitizeConfigName, validateUploadedFile } from '../utils/security.js';

export function createApiRouter() {
  const router = express.Router();

  router.get('/health', async (_req, res, next) => {
    try {
      const butane = await getButaneStatus();
      res.json({
        status: butane.available ? 'ready' : 'degraded',
        app: APP_META,
        toolchain: {
          ...PINNED_TOOLCHAIN,
          butane,
        },
        semanticRuleCount: SEMANTIC_RULES_CATALOG.length,
        limits: {
          maxConfigBytes: LIMITS.maxConfigBytes,
          cliTimeoutMs: LIMITS.cliTimeoutMs,
          allowedExtensions: [...LIMITS.allowedExtensions],
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/rules', (_req, res) => {
    res.json({
      total: SEMANTIC_RULES_CATALOG.length,
      rules: SEMANTIC_RULES_CATALOG,
    });
  });

  router.get('/samples', (_req, res) => {
    res.json({
      samples: SAMPLE_CONFIGURATIONS,
    });
  });

  router.post('/upload', (req, res) => {
    const { filename, content } = req.body || {};
    const validation = validateUploadedFile(filename, content);
    if (!validation.ok) {
      return res.status(400).json({ ok: false, error: validation.error });
    }
    return res.json({
      ok: true,
      filename: validation.safeName,
      byteLength: validation.byteLength,
      content,
    });
  });

  router.post('/validate', async (req, res, next) => {
    try {
      const { yaml, configName, options, recordHistory } = req.body || {};
      if (typeof yaml !== 'string') {
        return res.status(400).json({
          success: false,
          error: 'Request body must include string field "yaml".',
        });
      }

      const safeOptions = {
        strict: options?.strict !== false,
        defaultDiskCapacityMiB:
          typeof options?.defaultDiskCapacityMiB === 'number' &&
          Number.isFinite(options.defaultDiskCapacityMiB) &&
          options.defaultDiskCapacityMiB > 0
            ? Math.floor(options.defaultDiskCapacityMiB)
            : null,
        diskCapacities:
          options?.diskCapacities && typeof options.diskCapacities === 'object'
            ? options.diskCapacities
            : undefined,
      };

      const result = await runValidationPipeline(yaml, safeOptions);
      let historyRecord = null;
      if (recordHistory !== false) {
        historyRecord = await recordValidationResult(sanitizeConfigName(configName), result);
      }

      return res.json({
        ...result,
        configName: sanitizeConfigName(configName),
        historyId: historyRecord?.id ?? null,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/history', async (_req, res, next) => {
    try {
      const history = await getValidationHistory();
      res.json(history);
    } catch (err) {
      next(err);
    }
  });

  router.delete('/history', async (_req, res, next) => {
    try {
      await clearValidationHistory();
      res.json({ cleared: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/tests/fixtures', async (_req, res, next) => {
    try {
      const manifest = await loadTestManifest();
      res.json(manifest);
    } catch (err) {
      next(err);
    }
  });

  router.post('/tests/run', async (req, res, next) => {
    try {
      const category = typeof req.body?.category === 'string' ? req.body.category : null;
      const report = await runFixtureTestSuite(category);
      res.json(report);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
