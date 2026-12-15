const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempHome } = require('./helpers');

tempHome('devcrew-qa-headed-');
const { writeConfig } = require('../lib/playwright-run');
const { writeMcpConfig, SERVER } = require('../prepare');

const readSettings = (configFile) => JSON.parse(fs.readFileSync(path.join(path.dirname(configFile), 'qa-run.json'), 'utf8'));

test('Show browsers', async (t) => {
  await t.test('test runs are headless unless browsers are shown', () => {
    const projects = [{ name: 'cases', testDir: os.tmpdir(), files: ['ab12cd34.spec.ts'] }];
    const background = writeConfig(fs.mkdtempSync(path.join(os.tmpdir(), 'devcrew-qa-config-')), { projects, reporter: [] });
    assert.equal(readSettings(background).use.headless, true);
    const shown = writeConfig(fs.mkdtempSync(path.join(os.tmpdir(), 'devcrew-qa-config-')), { projects, reporter: [], headed: true });
    assert.equal(readSettings(shown).use.headless, false);
  });

  await t.test('the browser Claude Code learns with is visible only when asked', () => {
    const envOf = (options) => JSON.parse(fs.readFileSync(writeMcpConfig({ appId: 'shop', envId: 'staging', caseId: 'ab12cd34', runId: 'run-1', ...options }), 'utf8')).mcpServers[SERVER].env;
    assert.equal(envOf({}).DEVCREW_QA_HEADED, '0');
    assert.equal(envOf({ headed: true }).DEVCREW_QA_HEADED, '1');
    assert.equal(envOf({ mode: 'analyse' }).DEVCREW_QA_HEADED, '0', 'root-cause checks stay in the background');
  });
});
