// The smaller plugins built from devcrew (editions.js): what each contains, and that qa-crew's server
// opens the QA page. Run: node --test "toolkit/test/*.test.js"
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { TOKEN, call, freePort, tempHome } = require('../plugin/qa/test/helpers');

tempHome('devcrew-editions-');
const { build, SAFETY_HOOKS } = require('../editions');

const TOOLKIT = path.join(__dirname, '..');
const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devcrew-editions-out-'));
const list = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);
const read = (file) => fs.readFileSync(file, 'utf8');
const markdownIn = (dir) => fs.readdirSync(dir, { withFileTypes: true, recursive: true }).filter((entry) => entry.isFile() && entry.name.endsWith('.md')).map((entry) => path.join(entry.parentPath ?? entry.path, entry.name));

test('editions', async (t) => {
  const devcrew = JSON.parse(read(path.join(TOOLKIT, 'plugin', '.claude-plugin', 'plugin.json')));
  const qa = build('qa-crew', outputDir);
  const pm = build('pm-crew', outputDir);

  await t.test('qa-crew has only the QA page, PRD check and test cases from a PRD', () => {
    assert.deepEqual(list(path.join(qa, 'skills')), ['prd-check', 'qa', 'qa-from-prd']);
    assert.deepEqual(list(path.join(qa, 'agents')), ['prd-analyst.md', 'qa-automation.md']);
    assert.deepEqual(list(qa).filter((name) => !name.startsWith('.')), ['agents', 'hooks', 'office', 'qa', 'skills']);
    assert.ok(!fs.existsSync(path.join(qa, 'rules')), 'no team coding rules');
    assert.ok(!fs.existsSync(path.join(qa, 'office', 'test')) && !fs.existsSync(path.join(qa, 'qa', 'test')), 'no test folders');
    const manifest = JSON.parse(read(path.join(qa, '.claude-plugin', 'plugin.json')));
    assert.deepEqual([manifest.name, manifest.version], ['qa-crew', devcrew.version]);
  });

  await t.test('pm-crew has only PRD check', () => {
    assert.deepEqual(list(path.join(pm, 'skills')), ['prd-check']);
    assert.deepEqual(list(path.join(pm, 'agents')), ['prd-analyst.md']);
    assert.deepEqual(list(pm).filter((name) => !name.startsWith('.')), ['agents', 'hooks', 'skills']);
    assert.ok(fs.existsSync(path.join(pm, '.mcp.json')), 'Jira and Confluence, to read PRDs');
  });

  await t.test('both keep the safety hooks and nothing else', () => {
    for (const dir of [qa, pm]) {
      const hooks = JSON.parse(read(path.join(dir, 'hooks', 'hooks.json'))).hooks;
      assert.deepEqual(Object.keys(hooks), ['PreToolUse']);
      const scripts = hooks.PreToolUse.flatMap((entry) => entry.hooks.flatMap((hook) => hook.args)).map((arg) => path.basename(arg)).sort();
      assert.deepEqual(scripts, [...SAFETY_HOOKS].sort());
      for (const script of SAFETY_HOOKS) assert.ok(fs.existsSync(path.join(dir, 'hooks', script)));
    }
  });

  await t.test('commands are named after their plugin', () => {
    for (const [dir, name] of [[qa, 'qa-crew'], [pm, 'pm-crew']]) {
      for (const file of markdownIn(dir)) assert.ok(!read(file).includes('/devcrew:'), `${path.relative(dir, file)} still says /devcrew:`);
    }
    assert.match(read(path.join(qa, 'skills', 'qa', 'SKILL.md')), /localhost:4317\/qa/);
  });

  await t.test("qa-crew's server opens the QA page, which has no Office button", async (tt) => {
    const { createOfficeServer } = require(path.join(qa, 'office', 'server'));
    const port = await freePort();
    const office = createOfficeServer({ port, token: TOKEN, startQaRunner: () => ({ on() {}, exitCode: null }) });
    await new Promise((resolve) => office.server.listen(port, '127.0.0.1', resolve));
    tt.after(() => office.server.close());
    const root = await call(port, 'GET', '/');
    assert.equal(root.status, 200);
    assert.match(root.data, /url=\/qa/);
    const page = await call(port, 'GET', '/qa');
    const html = page.data;
    assert.equal(page.status, 200);
    assert.match(html, /run-show-browsers|Run test cycle/);
    assert.doesNotMatch(html, /topbar-link" href="\/"/);
  });

  await t.test('the installer reads the folder with or without --plugin, in any order', () => {
    const missing = path.join(os.tmpdir(), `no-such-folder-${process.pid}`);
    for (const order of [[missing], ['--plugin', 'qa-crew', missing], [missing, '--plugin', 'pm-crew']]) {
      const result = spawnSync(process.execPath, [path.join(TOOLKIT, 'install.js'), ...order], { encoding: 'utf8' });
      assert.match(result.stderr, /Project folder not found/, `${order.join(' ')}: the folder was not taken as the project`);
    }
  });

  await t.test('the installer refuses an unknown plugin', () => {
    const result = spawnSync(process.execPath, [path.join(TOOLKIT, 'install.js'), os.tmpdir(), '--plugin', 'everything'], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Unknown plugin "everything"/);
  });
});
