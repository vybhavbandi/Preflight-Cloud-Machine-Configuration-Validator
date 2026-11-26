import test from 'node:test';
import assert from 'node:assert/strict';
import { parseYamlWithLocations } from '../../backend/validators/syntax/yamlParser.js';
import {
  getButaneStatus,
  validateWithButaneSchema,
} from '../../backend/validators/schema/butaneValidator.js';
import { transpileToIgnition } from '../../backend/transpiler/butaneTranspiler.js';

const VALID_SAMPLE = `variant: fcos
version: 1.5.0
passwd:
  users:
    - name: core
      ssh_authorized_keys:
        - ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleValidKeyForPreflightTest core@test
`;

test('YAML parser tracks line positions and rejects duplicate keys', () => {
  const badYaml = parseYamlWithLocations(`variant: fcos
version: 1.5.0
variant: fcos
`);
  assert.equal(badYaml.valid, false);
  assert.equal(badYaml.errors[0].code, 'SYN-YAML-002');
  assert.equal(badYaml.errors[0].line, 3);
});

test('Pinned Butane 2.28.0 binary is available and validates schema strictly', async () => {
  const status = await getButaneStatus();
  assert.equal(status.available, true);
  assert.match(status.version, /2\.28\.0/);

  const validRes = await validateWithButaneSchema(VALID_SAMPLE);
  assert.equal(validRes.passed, true);
  assert.equal(validRes.exitCode, 0);

  const invalidRes = await validateWithButaneSchema(`variant: fcos
version: 1.5.0
unknown_butane_key: 42
`);
  assert.equal(invalidRes.passed, false);
  assert.equal(invalidRes.exitCode, 1);
  assert.ok(invalidRes.errors.length >= 1);
  assert.equal(invalidRes.errors[0].line, 3);
});

test('Transpiler generates valid Ignition JSON verified by ignition-validate', async () => {
  const res = await transpileToIgnition(VALID_SAMPLE);
  assert.equal(res.success, true);
  assert.equal(res.ignition?.ignition?.version, '3.4.0');
  assert.equal(res.ignitionValidated, true);
  assert.ok(res.rawJson.includes('"sshAuthorizedKeys"'));
});
