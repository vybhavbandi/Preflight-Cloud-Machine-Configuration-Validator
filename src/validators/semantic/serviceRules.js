import {
  createDiagnostic,
  normalizePosixPath,
  parseIniContent,
  resolveLocation,
  systemdEscapePath,
} from './context.js';

const INSTALL_DIRECTIVES = new Set([
  'WantedBy',
  'RequiredBy',
  'Also',
  'Alias',
  'DefaultInstance',
  'UpheldBy',
]);

/**
 * O3 Systemd Service & Mount Unit Rules (SEM-SVC-001 and SEM-SVC-002).
 */
export function validateServiceRules(ctx) {
  const errors = [];
  const warnings = [];
  const units = Array.isArray(ctx.data?.systemd?.units) ? ctx.data.systemd.units : [];

  units.forEach((unit, idx) => {
    if (!unit || typeof unit !== 'object') return;
    const unitPath = ['systemd', 'units', idx];
    const baseLoc = resolveLocation(ctx, unitPath);
    const name = typeof unit.name === 'string' ? unit.name.trim() : '';
    const hasContents = typeof unit.contents === 'string' && unit.contents.trim().length > 0;

    if (!hasContents) return;

    const contentsLoc = resolveLocation(ctx, [...unitPath, 'contents'], unitPath);
    const ini = parseIniContent(unit.contents, contentsLoc.line);

    // Rule 14: Enabled systemd units without an appropriate [Install] section
    if (unit.enabled === true) {
      const installEntries = ini.sections.Install || [];
      const hasValidInstallTarget = installEntries.some(
        (entry) => INSTALL_DIRECTIVES.has(entry.key) && entry.value.trim().length > 0
      );

      if (!hasValidInstallTarget) {
        const enabledLoc = resolveLocation(ctx, [...unitPath, 'enabled'], unitPath);
        errors.push(
          createDiagnostic({
            ruleId: 'SEM-SVC-001',
            category: 'service',
            severity: 'error',
            path: `$.systemd.units.${idx}`,
            line: enabledLoc.line || baseLoc.line,
            column: enabledLoc.column,
            message: `Systemd unit "${name}" has enabled: true but lacks an [Install] section with WantedBy=/RequiredBy=.`,
            reason: 'Enabling a systemd unit without an [Install] section produces no target symlink on boot, so the service will never start automatically.',
            suggestion: 'Add an [Install] section (e.g. "WantedBy=multi-user.target") or set "enabled: false".',
          })
        );
      }
    }

    // Rule 15: Mount unit names that do not match their Where= paths
    if (name.endsWith('.mount')) {
      const mountEntries = ini.sections.Mount || [];
      const whereEntry = mountEntries.find((e) => e.key === 'Where');

      if (!whereEntry || !whereEntry.value.trim()) {
        errors.push(
          createDiagnostic({
            ruleId: 'SEM-SVC-002',
            category: 'service',
            severity: 'error',
            path: `$.systemd.units.${idx}.contents`,
            line: contentsLoc.line,
            column: contentsLoc.column,
            message: `Mount unit "${name}" is missing a Where= directive in its [Mount] section.`,
            reason: 'Systemd requires every .mount unit to specify Where= matching its escaped unit filename.',
            suggestion: 'Add [Mount] with What=<device> and Where=<mount-path> matching the unit filename.',
          })
        );
      } else {
        const normWhere = normalizePosixPath(whereEntry.value.trim());
        const expectedUnitName = `${systemdEscapePath(normWhere)}.mount`;
        if (name !== expectedUnitName) {
          const nameLoc = resolveLocation(ctx, [...unitPath, 'name'], unitPath);
          errors.push(
            createDiagnostic({
              ruleId: 'SEM-SVC-002',
              category: 'service',
              severity: 'error',
              path: `$.systemd.units.${idx}.name`,
              line: nameLoc.line,
              column: nameLoc.column,
              message: `Mount unit name "${name}" does not match Where="${normWhere}" (expected "${expectedUnitName}").`,
              reason: 'Systemd refuses to load or activate .mount units whose filename does not exactly equal the escaped Where= mount path.',
              suggestion: `Rename unit "${name}" to "${expectedUnitName}", or update Where= to match the unit name.`,
            })
          );
        }
      }
    }
  });

  return { errors, warnings };
}
