// The QA's own Claude account, for the QA page: is Claude Code installed and signed in, and "Sign in with
// Claude", which runs Claude Code's own `claude auth login`. That opens the browser on claude.ai; the QA signs in
// with their company seat there and Claude Code keeps the login, exactly as when they type /login. The page never
// sees a password or a token: only whether the QA is signed in, the account's email and organization, and the
// sign-in link to open if the browser did not open by itself.
const { start, killTree } = require('./lib/spawn');
const { runClaude } = require('./lib/claude-run');
const { QaError } = require('./lib/store');

const STATUS_TIMEOUT_MS = 20 * 1000;
const STATUS_CACHE_MS = 5 * 1000;
const LOGIN_TIMEOUT_MS = 10 * 60 * 1000;
const URL_WAIT_MS = 15 * 1000;
// What claude.ai shows to paste back when the browser cannot hand the sign-in to Claude Code by itself.
const LOGIN_CODE = /^[\w#.~-]{8,1000}$/;

const clip = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : null);

/** Whether a failed start or run means "Claude Code is not installed" rather than another problem. */
const notInstalled = (text) => /not recognized as an internal or external command|command not found|ENOENT|No such file/i.test(String(text || ''));

function createClaudeAccount({ startProcess = start } = {}) {
  let login = null; // { child, url, error, finished }
  let lastError = null;
  let cached = null; // { at, value }

  /** Reads `claude auth status --json`. It answers JSON whether signed in (exit 0) or not (exit 1). */
  async function readStatus() {
    let result;
    try {
      result = await runClaude({ args: ['auth', 'status', '--json'], timeoutMs: STATUS_TIMEOUT_MS, startProcess });
    } catch (error) {
      return { installed: !notInstalled(error.code || error.message), loggedIn: false };
    }
    let parsed = null;
    try {
      parsed = JSON.parse(result.output);
    } catch {
      // Not JSON: Claude Code is missing, or too old to have `auth status`.
    }
    if (!parsed || typeof parsed !== 'object') return { installed: !notInstalled(`${result.errors} ${result.output}`) && result.code !== null && !result.timedOut, loggedIn: false, unknown: true };
    return {
      installed: true,
      loggedIn: parsed.loggedIn === true,
      method: clip(parsed.authMethod, 40),
      email: parsed.loggedIn ? clip(parsed.email, 200) : null,
      organization: parsed.loggedIn ? clip(parsed.orgName, 120) : null,
    };
  }

  async function status({ fresh = false } = {}) {
    if (fresh || !cached || Date.now() - cached.at > STATUS_CACHE_MS) cached = { at: Date.now(), value: await readStatus() };
    return { ...cached.value, signingIn: Boolean(login && !login.finished), loginUrl: login && !login.finished ? login.url : null, loginError: login ? null : lastError };
  }

  /**
   * Starts `claude auth login --claudeai` and resolves once it shows its sign-in link (it opens the browser
   * itself). The process keeps running until the QA has signed in in the browser, pasted the code, or cancelled.
   */
  async function startLogin() {
    const now = await status({ fresh: true });
    if (!now.installed) throw new QaError(503, 'Claude Code is not installed on this computer. Run the QA Crew setup again.');
    if (now.loggedIn) return now;
    if (login && !login.finished) return status();

    lastError = null;
    let child;
    try {
      child = await startProcess('claude', ['auth', 'login', '--claudeai'], { env: { ...process.env }, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) {
      throw new QaError(503, `Claude Code could not start the sign-in: ${error.message}`);
    }
    const job = { child, url: null, finished: false };
    login = job;
    let output = '';
    let seen = () => {};
    const urlShown = new Promise((resolve) => (seen = resolve));
    const read = (chunk) => {
      output = (output + chunk).slice(-8192);
      const url = output.match(/https:\/\/[^\s"'<>]+/);
      if (url && !job.url) {
        job.url = url[0];
        seen();
      }
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.stdin.on('error', () => {});
    const timer = setTimeout(() => killTree(child), LOGIN_TIMEOUT_MS);
    child.on('close', (code) => {
      clearTimeout(timer);
      job.finished = true;
      cached = null;
      if (login === job) {
        login = null;
        if (code !== 0 && !job.cancelled) lastError = 'The sign-in did not finish. Try again, and sign in with your company Claude account.';
      }
      seen();
    });
    await Promise.race([urlShown, new Promise((resolve) => setTimeout(resolve, URL_WAIT_MS))]);
    return status();
  }

  /** Hands the code claude.ai shows to the waiting sign-in, for when the browser could not do it by itself. */
  async function sendCode(code) {
    const value = String(code ?? '').trim();
    if (!login || login.finished) throw new QaError(409, 'No sign-in is waiting for a code. Press Sign in with Claude again.');
    if (!LOGIN_CODE.test(value)) throw new QaError(422, 'That doesn’t look like the code from the Claude page. Copy it again and paste it here.');
    login.child.stdin.write(`${value}\n`);
    return { ok: true };
  }

  function cancelLogin() {
    if (login && !login.finished) {
      login.cancelled = true;
      killTree(login.child);
    }
    login = null;
    lastError = null;
    return { ok: true };
  }

  return { status, startLogin, sendCode, cancelLogin, close: cancelLogin };
}

module.exports = { createClaudeAccount, LOGIN_CODE };
