// QA Crew setup (toolkit/qa-crew-setup): the icon files, the toolkit swap, quoting in the generated launch scripts,
// and a whole local setup run (from this toolkit folder instead of GitHub) with the launcher starting the QA server
// once, and setup stopping only that server when it runs again. Nothing is downloaded and nothing is installed into
// Claude Code: --no-plugin and --no-browser, and a stand-in claude in a temporary home folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { call, freePort, tempHome } = require('../plugin/qa/test/helpers');

const TOOLKIT = path.join(__dirname, '..');
const SETUP = path.join(TOOLKIT, 'qa-crew-setup');
const icon = require(path.join(SETUP, 'icon.js'));
const { findToolkit, swapToolkit, psQuote, shQuote, asQuote } = require(path.join(SETUP, 'setup.js'));

const temp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

/** The chunks of a PNG, each with its CRC checked. */
function pngChunks(buffer) {
  assert.deepEqual([...buffer.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunks = [];
  for (let offset = 8; offset < buffer.length; ) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    assert.equal(buffer.readUInt32BE(offset + 8 + length), icon.crc32(buffer.subarray(offset + 4, offset + 8 + length)), `${type} CRC`);
    chunks.push({ type, data });
    offset += 12 + length;
  }
  return chunks;
}

test('the icon: valid PNG, .ico and .icns files', () => {
  const chunks = pngChunks(icon.png(64));
  assert.deepEqual(chunks.map((chunk) => chunk.type), ['IHDR', 'IDAT', 'IEND']);
  assert.deepEqual([chunks[0].data.readUInt32BE(0), chunks[0].data.readUInt32BE(4), chunks[0].data[9]], [64, 64, 6]);
  const pixels = zlib.inflateSync(chunks[1].data);
  assert.equal(pixels.length, (64 * 4 + 1) * 64);
  const at = (x, y) => [...pixels.subarray(y * 257 + 1 + x * 4, y * 257 + 1 + x * 4 + 4)];
  assert.equal(at(0, 0)[3], 0, 'transparent corner');
  assert.deepEqual(at(32, 8).slice(0, 3).map((value) => value > 150), [true, false, false], 'accent colour inside');
  assert.ok(at(28, 42).slice(0, 3).every((value) => value > 230), 'the white tick');

  const ico = icon.ico([256, 32]);
  assert.deepEqual([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)], [0, 1, 2]);
  assert.deepEqual([ico[6], ico[22]], [0, 32], '256 is written as 0');
  const first = ico.subarray(ico.readUInt32LE(18), ico.readUInt32LE(18) + ico.readUInt32LE(14));
  assert.equal(pngChunks(first)[0].data.readUInt32BE(0), 256);

  const icns = icon.icns();
  assert.equal(icns.toString('ascii', 0, 4), 'icns');
  assert.equal(icns.readUInt32BE(4), icns.length);
  assert.equal(icns.toString('ascii', 8, 12), 'ic07');
});

test('the generated launch scripts quote paths with spaces and apostrophes', () => {
  assert.equal(psQuote("C:\\Users\\Ann O'Brien\\QA Crew"), "'C:\\Users\\Ann O''Brien\\QA Crew'");
  assert.equal(shQuote("/Users/ann o'brien/.qa-crew"), "'/Users/ann o'\\''brien/.qa-crew'");
  assert.equal(asQuote('/Users/a "b"/x\\y'), '"/Users/a \\"b\\"/x\\\\y"');
  const bash = spawnSync('bash', ['-c', `printf %s ${shQuote("it's here")}`], { encoding: 'utf8' });
  if (!bash.error) assert.equal(bash.stdout, "it's here");
});

test('the toolkit is found in a GitHub archive and swapped in as a whole', async () => {
  const extracted = temp('qa-crew-archive-');
  assert.equal(findToolkit(extracted), null);
  const toolkit = path.join(extracted, 'releaseguard-ai-abc123', 'toolkit');
  fs.mkdirSync(path.join(toolkit, 'plugin', '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(toolkit, 'install.js'), '');
  fs.writeFileSync(path.join(toolkit, 'plugin', '.claude-plugin', 'plugin.json'), '{}');
  fs.mkdirSync(path.join(extracted, 'releaseguard-ai-abc123', 'portal'));
  assert.equal(findToolkit(extracted), toolkit);

  const base = temp('qa-crew-swap-');
  fs.mkdirSync(path.join(base, 'toolkit'));
  fs.writeFileSync(path.join(base, 'toolkit', 'old.txt'), 'old');
  fs.mkdirSync(path.join(base, 'toolkit.new'));
  fs.writeFileSync(path.join(base, 'toolkit.new', 'new.txt'), 'new');
  await swapToolkit(base);
  assert.deepEqual(fs.readdirSync(base).sort(), ['toolkit']);
  assert.deepEqual(fs.readdirSync(path.join(base, 'toolkit')), ['new.txt']);
});

test('a whole local setup: toolkit, QA page, icon, version; the launcher starts one server; setup again stops only it', async (t) => {
  const dataHome = tempHome('qa-crew-setup-data-');
  const userHome = temp('qa-crew-setup-user-');
  const base = path.join(temp('qa-crew-setup-base-'), 'QA Crew');
  const shortcuts = temp('qa-crew-setup-links-');
  // A stand-in Claude Code where Anthropic's installer puts it; setup only checks that it is there.
  fs.mkdirSync(path.join(userHome, '.local', 'bin'), { recursive: true });
  fs.writeFileSync(path.join(userHome, '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude'), '', { mode: 0o755 });
  const port = await freePort();
  const env = { ...process.env, USERPROFILE: userHome, HOME: userHome, DEVCREW_HOME: dataHome, DEVCREW_OFFICE_PORT: String(port), QA_CREW_SHORTCUT_DIRS: shortcuts };
  delete env.QA_CREW_HOME;
  const setup = (...extra) => spawnSync(process.execPath, [path.join(SETUP, 'setup.js'), '--base', base, '--source', TOOLKIT, '--no-plugin', '--no-browser', ...(process.platform === 'win32' ? [] : ['--no-shortcuts']), ...extra], { env, encoding: 'utf8', timeout: 120000 });
  const info = async () => (await call(port, 'GET', '/api/qa/updates').catch(() => ({ json: null }))).json;
  t.after(async () => {
    const running = await info();
    if (running?.pid) {
      try {
        process.kill(running.pid);
      } catch {
        // Already stopped.
      }
    }
  });

  const first = setup('--no-start');
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.ok(fs.existsSync(path.join(base, 'toolkit', 'install.js')));
  assert.ok(!fs.existsSync(path.join(base, 'toolkit', 'node_modules')));
  assert.ok(fs.existsSync(path.join(base, 'toolkit', 'editions', 'qa-crew', 'office', 'server.js')), 'the QA page is built');
  assert.ok(!fs.readFileSync(path.join(base, 'toolkit', 'editions', 'qa-crew', 'office', 'public', 'qa.html'), 'utf8').includes('href="/">'), 'qa-crew has no Office link');
  const version = JSON.parse(fs.readFileSync(path.join(base, 'version.json'), 'utf8'));
  assert.deepEqual([version.repo, version.ref, version.sha, version.source], ['theursolutions/releaseguard-ai', 'main', null, 'local']);
  assert.ok(fs.readFileSync(path.join(base, 'logs', 'setup.log'), 'utf8').includes('Copying the toolkit'));
  assert.ok(!fs.existsSync(path.join(base, 'update-status.json')), 'only updates write a status for the page');
  if (process.platform === 'win32') {
    assert.deepEqual(fs.readdirSync(shortcuts), ['QA Crew.lnk']);
    assert.ok(fs.statSync(path.join(base, 'qa-crew.ico')).size > 1000);
    assert.match(fs.readFileSync(path.join(base, 'launch.ps1'), 'utf8'), /launch\.js' --base '.*QA Crew'/);
  }

  // The launcher starts the QA server once; it runs with QA_CREW_HOME, so the page offers updates.
  const launch = () => spawnSync(process.execPath, [path.join(base, 'toolkit', 'qa-crew-setup', 'launch.js'), '--base', base, '--no-open'], { env, encoding: 'utf8', timeout: 60000 });
  assert.equal(launch().status, 0);
  const running = await info();
  assert.deepEqual([running.managed, path.resolve(running.home)], [true, path.resolve(base)]);
  assert.equal((await call(port, 'GET', '/qa')).status, 200);
  assert.equal(launch().status, 0);
  assert.equal((await info()).pid, running.pid, 'a second launch opens the same server');

  // Setup again (an update): it stops that server, swaps the toolkit and starts it again.
  fs.writeFileSync(path.join(base, 'toolkit', 'stale.txt'), 'from the old version');
  const again = setup('--update');
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.ok(!fs.existsSync(path.join(base, 'toolkit', 'stale.txt')), 'the toolkit is replaced as a whole');
  assert.equal(JSON.parse(fs.readFileSync(path.join(base, 'update-status.json'), 'utf8')).status, 'done');
  // The test's HTTP agent may first reuse a kept-alive connection to the stopped server: ask again.
  let restarted = await info();
  for (let i = 0; i < 10 && !restarted; i += 1) restarted = await new Promise((resolve) => setTimeout(resolve, 300)).then(info);
  assert.ok(restarted?.managed && restarted.pid !== running.pid, 'a new server runs the new version');
  assert.ok(fs.readFileSync(path.join(base, 'logs', 'update.log'), 'utf8').includes('Stopping the QA server'));
});
