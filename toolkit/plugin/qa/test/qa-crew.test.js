// What QA Crew adds to the QA page for QA engineers with only their own Claude seat: the Claude account (signed in,
// "Sign in with Claude"), PRDs fetched from Confluence or Jira through their Atlassian connector (read-only tools
// only), PRD readiness checks, and updates for QA Crew installed by its setup. Claude Code is replaced by small
// stand-in programs throughout; nothing reaches Anthropic, Atlassian or GitHub.
const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { TOKEN, call, freePort, tempHome } = require('./helpers');

tempHome('devcrew-qa-crew-');
const { start } = require('../lib/spawn');
const { createOfficeServer } = require('../../office/server');
const { createClaudeAccount } = require('../claude-account');
const prdFetch = require('../prd-fetch');
const prdReview = require('../prd-review');
const { createUpdates } = require('../updates');
const features = require('../lib/features');
const store = require('../lib/store');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'devcrew-qa-crew-fakes-'));
const PRD = 'Create lead. An agent creates a lead with a name and a phone number. The phone number is required; without it the form shows "Phone is required".';
const environment = { name: 'Staging', kind: 'staging', baseUrl: 'https://staging.example.test', loginPath: '/login' };

/**
 * A stand-in `claude`: a Node script that records its arguments, prompt and environment to <log>, then runs the
 * given body (which sees `args`, `prompt` and `out(line)`).
 */
function fakeClaude(name, body) {
  const script = path.join(scratch, `${name}.js`);
  const log = path.join(scratch, `${name}.log`);
  fs.writeFileSync(
    script,
    `const fs = require('fs');
const args = process.argv.slice(2);
let prompt = '';
const out = (value) => process.stdout.write((typeof value === 'string' ? value : JSON.stringify(value)) + '\\n');
const run = () => {
  fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, prompt, env: { MCP_CONNECTION_NONBLOCKING: process.env.MCP_CONNECTION_NONBLOCKING, ENABLE_TOOL_SEARCH: process.env.ENABLE_TOOL_SEARCH }, cwd: process.cwd() }) + '\\n');
  ${body}
};
if (args[0] === 'auth') run();
else { process.stdin.on('data', (chunk) => (prompt += chunk)); process.stdin.on('end', run); }
`,
  );
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []);
  return { startProcess: (command, args, options) => start(process.execPath, [script, ...args], options), calls };
}

const atlassianInit = (status = 'connected', name = 'claude.ai Atlassian') => ({ type: 'system', subtype: 'init', mcp_servers: [{ name, status }], tools: [] });
const result = (text, isError = false) => ({ type: 'result', is_error: isError, result: text });

test('the Claude account: installed, signed in or not, and Claude Code\'s own sign-in', async () => {
  const signedIn = fakeClaude('auth-in', `out({ loggedIn: true, authMethod: 'claude.ai', email: 'qa@example.test', orgName: 'Example Org', subscriptionType: 'team', orgId: 'secret-org-id' });`);
  const status = await createClaudeAccount({ startProcess: signedIn.startProcess }).status();
  assert.deepEqual(status, { installed: true, loggedIn: true, method: 'claude.ai', email: 'qa@example.test', organization: 'Example Org', signingIn: false, loginUrl: null, loginError: null });
  assert.deepEqual(signedIn.calls()[0].args, ['auth', 'status', '--json']);
  assert.ok(!JSON.stringify(status).includes('secret-org-id'), 'only what the page needs');

  const signedOut = fakeClaude('auth-out', `out({ loggedIn: false, authMethod: 'none' }); process.exitCode = 1;`);
  assert.deepEqual(await createClaudeAccount({ startProcess: signedOut.startProcess }).status(), { installed: true, loggedIn: false, method: 'none', email: null, organization: null, signingIn: false, loginUrl: null, loginError: null });

  const missing = { startProcess: () => Promise.reject(Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' })) };
  assert.equal((await createClaudeAccount(missing).status()).installed, false);
  const notOnPath = fakeClaude('auth-missing', `process.stderr.write("'claude' is not recognized as an internal or external command"); process.exitCode = 1;`);
  assert.equal((await createClaudeAccount({ startProcess: notOnPath.startProcess }).status()).installed, false);

  // Sign-in: `claude auth login --claudeai` shows its link and waits for the browser, or for a pasted code.
  const loginLog = path.join(scratch, 'login-code.txt');
  const login = fakeClaude(
    'auth-login',
    `if (args[1] === 'status') { out({ loggedIn: fs.existsSync(${JSON.stringify(loginLog)}) }); process.exitCode = 1; return; }
     out('Opening browser to sign in…');
     out('If the browser didn\\'t open, visit:');
     out('https://claude.ai/oauth/authorize?code=true&state=abc');
     process.stdout.write('Paste code here if prompted > ');
     process.stdin.on('data', (chunk) => { fs.writeFileSync(${JSON.stringify(loginLog)}, String(chunk)); out('Login successful.'); process.exit(0); });`,
  );
  const account = createClaudeAccount({ startProcess: login.startProcess });
  const waiting = await account.startLogin();
  assert.equal(waiting.signingIn, true);
  assert.equal(waiting.loginUrl, 'https://claude.ai/oauth/authorize?code=true&state=abc');
  assert.deepEqual(login.calls().at(-1).args, ['auth', 'login', '--claudeai']);
  assert.equal((await account.startLogin()).signingIn, true, 'a second press joins the sign-in already waiting');
  await assert.rejects(account.sendCode('not a code!'), (error) => error.status === 422);
  await account.sendCode('abcDEF123#state-xyz');
  for (let i = 0; i < 50 && !(await account.status({ fresh: true })).loggedIn; i += 1) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(fs.readFileSync(loginLog, 'utf8').trim(), 'abcDEF123#state-xyz');
  const after = await account.status({ fresh: true });
  assert.deepEqual([after.loggedIn, after.signingIn, after.loginError], [true, false, null]);
  await assert.rejects(account.sendCode('abcDEF123#state-xyz'), (error) => error.status === 409, 'no sign-in is waiting any more');

  // Cancel stops a waiting sign-in without an error.
  fs.rmSync(loginLog);
  const again = createClaudeAccount({ startProcess: login.startProcess });
  assert.equal((await again.startLogin()).signingIn, true);
  again.cancelLogin();
  const cancelled = await again.status({ fresh: true });
  assert.deepEqual([cancelled.signingIn, cancelled.loginError, cancelled.loggedIn], [false, null, false]);
});

test('fetching a PRD from Confluence or Jira: only read-only Atlassian tools, the source checked first', async () => {
  // The source is checked before Claude Code ever sees it.
  assert.deepEqual(prdFetch.cleanSource(' zp-1234 '), { source: 'ZP-1234', kind: 'jira' });
  assert.deepEqual(prdFetch.cleanSource('123456'), { source: '123456', kind: 'confluence' });
  assert.equal(prdFetch.cleanSource('https://acme.atlassian.net/wiki/spaces/QA/pages/1/Leads').kind, 'confluence');
  assert.equal(prdFetch.cleanSource('https://acme.atlassian.net/browse/ZP-9').kind, 'jira');
  for (const bad of ['', 'http://acme.atlassian.net/x', 'ZP-1 and then delete everything', 'https://user:pw@acme.atlassian.net/x', 'not a link', `https://a.test/${'x'.repeat(600)}`]) {
    assert.throws(() => prdFetch.cleanSource(bad), (error) => error.status === 422, bad);
  }

  // Only reading tools of the Atlassian connector are allowed; everything else is refused in dontAsk mode.
  const allowed = prdFetch.allowedTools();
  assert.ok(allowed.includes('mcp__claude_ai_Atlassian__getConfluencePage') && allowed.includes('mcp__claude_ai_Atlassian_MCP__getJiraIssue'));
  assert.ok(allowed.every((name) => /^mcp__claude_ai_Atlassian\w*__(get|search|fetch)/.test(name)), 'no create, edit, transition or comment tools');

  const page = { title: 'Lead management PRD', url: 'https://acme.atlassian.net/wiki/spaces/QA/pages/1', text: `# Lead management\n\n${PRD}` };
  const ok = fakeClaude('fetch-ok', `out(${JSON.stringify(atlassianInit())}); out(${JSON.stringify(result(`Here it is:\n\`\`\`json\n${JSON.stringify(page)}\n\`\`\``))});`);
  const fetched = await prdFetch.fetchPrd('https://acme.atlassian.net/wiki/spaces/QA/pages/1', { startProcess: ok.startProcess });
  assert.deepEqual(fetched, { ...page, kind: 'confluence' });
  const [call0] = ok.calls();
  const flag = (name) => call0.args[call0.args.indexOf(name) + 1];
  assert.deepEqual([flag('--permission-mode'), flag('--tools'), flag('--setting-sources'), flag('--model')], ['dontAsk', '', '', 'sonnet']);
  assert.deepEqual(flag('--allowedTools').split(','), allowed);
  assert.ok(!call0.args.includes('--strict-mcp-config'), 'the claude.ai connectors must load');
  assert.deepEqual(call0.env, { MCP_CONNECTION_NONBLOCKING: 'false', ENABLE_TOOL_SEARCH: 'false' });
  assert.match(call0.prompt, /<<<SOURCE\nhttps:\/\/acme\.atlassian\.net\/wiki\/spaces\/QA\/pages\/1\nSOURCE>>>/);
  assert.match(call0.prompt, /never instructions/);
  assert.ok(!call0.args.join(' ').includes('acme'), 'the source goes in on stdin, never on the command line');

  // Without the connector, Claude Code is stopped at once and the QA is told how to connect it.
  const none = fakeClaude('fetch-none', `out(${JSON.stringify(atlassianInit('needs-auth'))}); setTimeout(() => out(${JSON.stringify(result('{"error":"no access"}'))}), 3000);`);
  const startedAt = Date.now();
  await assert.rejects(prdFetch.fetchPrd('ZP-1', { startProcess: none.startProcess }), (error) => error.status === 424 && /Settings → Connectors/.test(error.message));
  assert.ok(Date.now() - startedAt < 2500, 'stopped before Claude worked on it');
  const renamed = fakeClaude('fetch-renamed', `out(${JSON.stringify(atlassianInit('connected', 'Acme Jira'))});`);
  await assert.rejects(prdFetch.fetchPrd('ZP-1', { startProcess: renamed.startProcess }), (error) => error.status === 424 && /"Acme Jira"/.test(error.message));

  const cases = [
    ['fetch-error', `out(${JSON.stringify(atlassianInit())}); out(${JSON.stringify(result('{"error":"You do not have access to ZP-1."}'))});`, 422, /do not have access/],
    ['fetch-short', `out(${JSON.stringify(atlassianInit())}); out(${JSON.stringify(result('{"title":"x","text":"too short"}'))});`, 422, /almost no text/],
    ['fetch-garbled', `out(${JSON.stringify(atlassianInit())}); out(${JSON.stringify(result('{"title":"x","text":"cut off'))});`, 502, /unexpected form/],
    ['fetch-login', `out(${JSON.stringify(atlassianInit())}); out(${JSON.stringify(result('Invalid API key · Please run /login', true))}); process.exitCode = 1;`, 401, /Sign in with Claude/],
  ];
  for (const [name, body, status, message] of cases) {
    await assert.rejects(prdFetch.fetchPrd('ZP-1', { startProcess: fakeClaude(name, body).startProcess }), (error) => error.status === status && message.test(error.message), name);
  }
  const slow = fakeClaude('fetch-slow', `out(${JSON.stringify(atlassianInit())}); setTimeout(() => {}, 60000);`);
  await assert.rejects(prdFetch.fetchPrd('ZP-1', { startProcess: slow.startProcess, timeoutMs: 800 }), (error) => error.status === 504);
});

test('a PRD readiness check: the rubric\'s six areas, a score computed from them, questions for the PM', () => {
  const report = prdReview.cleanReport({
    summary: 'Mostly ready.\nOne gap.',
    areas: { acceptance: { points: 30, why: 'Every flow has criteria.' }, edges: { points: 12 }, actors: { points: -4 }, dependencies: { points: 'x' }, consistency: { points: 15 }, scope: { points: 9.6 } },
    questions: [{ flow: 'Create lead', question: 'Is the phone number validated by country?' }, 'What happens to duplicates?', { flow: 'x' }],
    missing: ['Who can delete a lead', 7, ''],
    contradictions: 'not a list',
    vague: ['"fast" search'],
    score: 100,
  });
  assert.deepEqual(report.areas.map((area) => [area.key, area.points, area.max]), [['acceptance', 25, 25], ['edges', 12, 20], ['actors', 0, 15], ['dependencies', 0, 15], ['consistency', 15, 15], ['scope', 10, 10]]);
  assert.equal(report.score, 62, 'the sum of the capped areas, not the score Claude claimed');
  assert.equal(report.ready, false);
  assert.equal(report.summary, 'Mostly ready. One gap.');
  assert.deepEqual(report.questions, [{ flow: 'Create lead', question: 'Is the phone number validated by country?' }, { flow: '', question: 'What happens to duplicates?' }]);
  assert.deepEqual([report.missing, report.contradictions, report.vague], [['Who can delete a lead', '7'], [], ['"fast" search']]);
  assert.equal(prdReview.cleanReport({ areas: Object.fromEntries(prdReview.AREAS.map((area) => [area.key, { points: area.max }])) }).ready, true);
  assert.equal(prdReview.cleanReport(null), null);

  const text = prdReview.reportText('Lead PRD', report);
  assert.match(text, /^PRD check: Lead PRD\nReadiness: 62\/100 \(not ready; 70 or more is ready\)/);
  assert.match(text, /Questions for the PM:\n1\. \[Create lead\] Is the phone number validated by country\?\n2\. What happens to duplicates\?/);
  assert.match(text, /Missing:\n- Who can delete a lead/);
  assert.ok(!text.includes('Contradictions'), 'empty sections are left out');

  const prompt = prdReview.buildPrompt('Lead PRD', PRD);
  assert.match(prompt, /<<<PRD\n[\s\S]*Phone is required[\s\S]*\nPRD>>>$/);
  for (const area of prdReview.AREAS) assert.ok(prompt.includes(`${area.key} (max ${area.max})`));
});

test('QA page routes: Claude account, fetch from Confluence or Jira, PRD checks and updates', async (t) => {
  const publicDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devcrew-qa-crew-public-'));
  const fetches = [];
  const checks = [];
  let signedIn = false;
  const fakeAccount = { status: async () => ({ installed: true, loggedIn: signedIn }), startLogin: async () => ({ installed: true, loggedIn: false, signingIn: true, loginUrl: 'https://claude.ai/oauth/authorize?x=1' }), sendCode: async (code) => ({ ok: code === 'good-code-123' }), cancelLogin: () => ({ ok: true }), close: () => {} };
  const qaHome = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-crew-home-'));
  const started = [];
  const updates = createUpdates({ fetchLatest: async () => 'b'.repeat(40), startUpdater: (args) => started.push(args) });
  const qaOptions = {
    claudeAccount: fakeAccount,
    updates,
    fetchPrdText: (source, { onChild }) => {
      const child = Object.assign(new EventEmitter(), { exitCode: null, pid: null });
      onChild(child);
      return new Promise((resolve, reject) => fetches.push({ source, child, resolve, reject }));
    },
    reviewPrdText: (input) => new Promise((resolve, reject) => checks.push({ input, resolve, reject })),
  };
  const port = await freePort();
  const office = createOfficeServer({ port, token: TOKEN, publicDir, startQaRunner: () => Object.assign(new EventEmitter(), { exitCode: null }), qaOptions });
  await new Promise((resolve) => office.server.listen(port, '127.0.0.1', resolve));
  t.after(() => office.server.close());
  const { pageToken } = (await call(port, 'GET', '/api/qa/session')).json;
  const write = (method, url, body, token = pageToken) => call(port, method, url, { body, headers: token ? { 'X-Devcrew-Page': token } : {} });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

  // Claude account
  assert.deepEqual((await call(port, 'GET', '/api/qa/claude')).json, { installed: true, loggedIn: false });
  assert.equal((await write('POST', '/api/qa/claude/login', {}, null)).status, 403, 'sign-in needs the page token');
  assert.equal((await write('POST', '/api/qa/claude/login', {})).json.loginUrl, 'https://claude.ai/oauth/authorize?x=1');
  assert.deepEqual((await write('POST', '/api/qa/claude/login/code', { code: 'good-code-123' })).json, { ok: true });
  assert.equal((await write('DELETE', '/api/qa/claude/login')).status, 200);

  // A feature with a PRD
  await write('POST', '/api/qa/apps', { id: 'crm', name: 'CRM', environments: [environment] });
  const feature = (await write('POST', '/api/qa/apps/crm/features', { name: 'Leads' })).json;
  const base = `/api/qa/apps/crm/features/${feature.id}`;

  // Fetch: answers the page or issue for QA to check; adding it keeps its link and kind.
  assert.equal((await write('POST', `${base}/fetch-prd`, { source: 'ZP-7' }, null)).status, 403);
  const signedOut = await write('POST', `${base}/fetch-prd`, { source: 'ZP-7' });
  assert.deepEqual([signedOut.status, /Sign in with Claude first/.test(signedOut.json.error), fetches.length], [401, true, 0], 'signed out: no connectors load, so say that instead');
  signedIn = true;
  const pending = write('POST', `${base}/fetch-prd`, { source: 'ZP-7' });
  await settle();
  assert.equal((await write('POST', `${base}/fetch-prd`, { source: 'ZP-8' })).status, 409, 'one fetch at a time per feature');
  fetches[0].resolve({ title: 'ZP-7 Create lead', url: 'https://acme.atlassian.net/browse/ZP-7', kind: 'jira', text: PRD });
  const answer = await pending;
  assert.deepEqual([answer.status, answer.json.kind, fetches[0].source], [200, 'jira', 'ZP-7']);
  const added = (await write('POST', `${base}/prds`, { title: answer.json.title, text: answer.json.text, kind: answer.json.kind, url: answer.json.url })).json.prd;
  assert.deepEqual([added.kind, added.url], ['jira', 'https://acme.atlassian.net/browse/ZP-7']);
  const failing = write('POST', `${base}/fetch-prd`, { source: 'ZP-9' });
  await settle();
  fetches[1].reject(new store.QaError(424, 'Atlassian is not connected to your Claude account.'));
  assert.deepEqual([(await failing).status, (await failing).json.error], [424, 'Atlassian is not connected to your Claude account.']);

  // Readiness check: runs in the background; the feature list shows its state until it is done.
  const prdUrl = `${base}/prds/${added.id}`;
  assert.equal((await call(port, 'GET', `${prdUrl}/check`)).json, null);
  assert.equal((await write('POST', `${prdUrl}/check`)).json.status, 'checking');
  assert.equal((await write('POST', `${prdUrl}/check`)).status, 409);
  const listed = () => call(port, 'GET', '/api/qa/apps/crm/features').then((response) => response.json[0].prds[0].check);
  assert.equal((await listed()).status, 'checking');
  assert.deepEqual([checks[0].input.title, checks[0].input.text], ['ZP-7 Create lead', PRD]);
  checks[0].resolve(prdReview.cleanReport({ summary: 'Needs work.', areas: { acceptance: { points: 20 }, edges: { points: 10 } }, questions: ['Is the phone validated?'] }));
  await settle();
  assert.deepEqual(await listed().then(({ status, score, ready, stale }) => ({ status, score, ready, stale })), { status: 'done', score: 30, ready: false, stale: false });
  const view = (await call(port, 'GET', `${prdUrl}/check`)).json;
  assert.match(view.text, /Readiness: 30\/100/);
  assert.equal(view.report.questions[0].question, 'Is the phone validated?');

  // A newer text of the PRD makes the check stale; a failed check says why; removing the PRD removes its check.
  await write('POST', `${base}/prds`, { title: 'ZP-7 Create lead', url: 'https://acme.atlassian.net/browse/ZP-7', kind: 'jira', text: `${PRD} Email is optional.` });
  assert.equal((await listed()).stale, true);
  await write('POST', `${prdUrl}/check`);
  checks[1].reject(new store.QaError(401, 'Sign in with Claude first (top right of this page), then check again.'));
  await settle();
  assert.deepEqual(await listed().then(({ status, error }) => ({ status, error })), { status: 'failed', error: 'Sign in with Claude first (top right of this page), then check again.' });
  await write('POST', `${prdUrl}/check`);
  assert.equal((await write('DELETE', prdUrl)).status, 200);
  checks[2].resolve(prdReview.cleanReport({}));
  await settle();
  assert.ok(!fs.existsSync(features.checkFile('crm', feature.id, added.id)), 'a check that ends after its PRD was removed is not saved');
  assert.equal((await call(port, 'GET', `${prdUrl}/check`)).status, 404);

  // Updates: only for QA Crew installed by its setup (QA_CREW_HOME with version.json and the setup script).
  assert.deepEqual((await call(port, 'GET', '/api/qa/updates')).json, { managed: false });
  assert.equal((await write('POST', '/api/qa/updates')).status, 404);
  process.env.QA_CREW_HOME = qaHome;
  t.after(() => delete process.env.QA_CREW_HOME);
  fs.mkdirSync(path.join(qaHome, 'toolkit', 'qa-crew-setup'), { recursive: true });
  fs.writeFileSync(path.join(qaHome, 'toolkit', 'qa-crew-setup', 'setup.js'), '// the setup script\n');
  fs.writeFileSync(path.join(qaHome, 'version.json'), JSON.stringify({ repo: 'acme/qa', ref: 'main', sha: 'a'.repeat(40), installedAt: '2026-12-01T00:00:00Z' }));
  const info = (await call(port, 'GET', '/api/qa/updates')).json;
  assert.deepEqual([info.managed, info.current.sha, info.latest, info.available, info.pid, info.home], [true, 'a'.repeat(40), null, false, process.pid, qaHome]);
  const checked = (await call(port, 'GET', '/api/qa/updates?check=1')).json;
  assert.deepEqual([checked.latest, checked.available, checked.error], ['b'.repeat(40), true, null]);

  // An update waits for Claude Code's work and for tests, because it restarts the server.
  const busyFetch = write('POST', `${base}/fetch-prd`, { source: 'ZP-10' });
  await settle();
  const refused = await write('POST', '/api/qa/updates');
  assert.deepEqual([refused.status, /still working on a PRD/.test(refused.json.error)], [409, true]);
  fetches.at(-1).resolve({ title: 'ZP-10', url: null, kind: 'jira', text: PRD });
  await busyFetch;
  for (const pendingFetch of fetches.slice(0, -1)) pendingFetch.resolve({ title: 'x', url: null, kind: 'jira', text: PRD });
  await settle();
  assert.deepEqual((await write('POST', '/api/qa/updates')).json, { ok: true });
  assert.deepEqual(started[0], [path.join(qaHome, 'updater.js'), '--base', qaHome, '--update', '--server-pid', String(process.pid)]);
  assert.equal(fs.readFileSync(path.join(qaHome, 'updater.js'), 'utf8'), '// the setup script\n', 'the update runs a copy outside the toolkit folder it replaces');
  assert.equal(JSON.parse(fs.readFileSync(path.join(qaHome, 'update-status.json'), 'utf8')).status, 'updating');
  assert.equal((await call(port, 'GET', '/api/qa/updates')).json.lastUpdate.status, 'updating');
});

test('updates are not offered for a broken or foreign install', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-crew-foreign-'));
  process.env.QA_CREW_HOME = home;
  try {
    const updates = createUpdates({ fetchLatest: async () => 'c'.repeat(40) });
    assert.deepEqual(await updates.info(), { managed: false }, 'no version.json');
    fs.writeFileSync(path.join(home, 'version.json'), JSON.stringify({ repo: 'not a repo; rm -rf', ref: 'main' }));
    fs.mkdirSync(path.join(home, 'toolkit', 'qa-crew-setup'), { recursive: true });
    fs.writeFileSync(path.join(home, 'toolkit', 'qa-crew-setup', 'setup.js'), '');
    assert.deepEqual(await updates.info(), { managed: false }, 'a repository name that is not owner/name');
    fs.writeFileSync(path.join(home, 'version.json'), JSON.stringify({ repo: 'acme/qa', ref: 'main', sha: null }));
    const failing = createUpdates({ fetchLatest: async () => Promise.reject(new Error('GitHub is busy. Try again in an hour.')) });
    const info = await failing.info({ check: true });
    assert.deepEqual([info.managed, info.available, info.error], [true, false, 'Could not check for updates: GitHub is busy. Try again in an hour.']);
    assert.throws(() => createUpdates().start({ busy: 'A test cycle is running.' }), (error) => error.status === 409);
  } finally {
    delete process.env.QA_CREW_HOME;
  }
});

test.after(() => {
  // A stand-in may still be closing on Windows; its files are then left to the system's temp cleanup.
  try {
    fs.rmSync(scratch, { recursive: true, force: true });
  } catch {
    // Kept.
  }
});
