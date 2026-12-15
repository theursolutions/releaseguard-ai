// "Check for updates" on the QA page. Only for QA Crew installed by its setup (toolkit/qa-crew-setup): the launcher
// starts this server with QA_CREW_HOME set to the install folder, which holds version.json (the GitHub commit
// installed) and the setup script. An update runs that script again, as a separate process: it downloads the
// latest toolkit, stops this server, swaps the toolkit folder, reinstalls the plugin and starts the server again.
// QA's apps, cases, accounts and reports live in ~/.devcrew and are never touched.
const fs = require('fs');
const https = require('https');
const path = require('path');
const { spawn } = require('child_process');
const { QaError } = require('./lib/store');

const REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
const REF = /^[\w./-]{1,100}$/;
const SHA = /^[0-9a-f]{40}$/;
const CHECK_TIMEOUT_MS = 10 * 1000;

const home = () => process.env.QA_CREW_HOME || '';
const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

/** The installed version, or null when this server was not started by QA Crew's launcher. */
function installed() {
  const base = home();
  if (!base || !path.isAbsolute(base)) return null;
  const version = readJson(path.join(base, 'version.json'));
  if (!version || !REPO.test(String(version.repo)) || !REF.test(String(version.ref))) return null;
  if (!fs.existsSync(path.join(base, 'toolkit', 'qa-crew-setup', 'setup.js'))) return null;
  return { base, repo: version.repo, ref: version.ref, sha: SHA.test(String(version.sha)) ? version.sha : null, installedAt: String(version.installedAt || '') || null };
}

/** The newest commit of the branch on GitHub (one unauthenticated API call). */
function latestCommit(repo, ref) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      `https://api.github.com/repos/${repo}/commits/${encodeURIComponent(ref)}`,
      { headers: { Accept: 'application/vnd.github.sha', 'User-Agent': 'qa-crew-setup' }, timeout: CHECK_TIMEOUT_MS },
      (res) => {
        let body = '';
        res.on('data', (chunk) => (body = (body + chunk).slice(0, 4096)));
        res.on('end', () => {
          const sha = body.trim();
          if (res.statusCode === 200 && SHA.test(sha)) return resolve(sha);
          reject(new Error(res.statusCode === 403 || res.statusCode === 429 ? 'GitHub is busy. Try again in an hour.' : `GitHub answered ${res.statusCode}.`));
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('GitHub did not answer.')));
    req.on('error', reject);
  });
}

function spawnUpdater(args, { base }) {
  fs.mkdirSync(path.join(base, 'logs'), { recursive: true });
  const log = fs.openSync(path.join(base, 'logs', 'update.log'), 'a');
  const child = spawn(process.execPath, args, { cwd: base, detached: true, stdio: ['ignore', log, log], windowsHide: true, env: process.env });
  child.unref();
  fs.closeSync(log);
}

function createUpdates({ fetchLatest = latestCommit, startUpdater = spawnUpdater } = {}) {
  let checked = null; // { at, sha, error }

  /** What the page shows. With check, asks GitHub whether a newer version exists. */
  async function info({ check = false } = {}) {
    const current = installed();
    if (!current) return { managed: false };
    const last = readJson(path.join(current.base, 'update-status.json'));
    const lastUpdate = last && ['updating', 'done', 'failed'].includes(last.status) ? { status: last.status, error: last.status === 'failed' ? String(last.error || '').slice(0, 300) : null, at: String(last.at || '') || null } : null;
    if (check) {
      try {
        checked = { at: Date.now(), sha: await fetchLatest(current.repo, current.ref), error: null };
      } catch (error) {
        checked = { at: Date.now(), sha: null, error: `Could not check for updates: ${error.message}` };
      }
    }
    const latest = checked?.sha || null;
    return {
      managed: true,
      // The QA Crew setup asks for this to stop this server, and only this one, before it swaps the toolkit.
      pid: process.pid,
      home: current.base,
      current: { sha: current.sha, installedAt: current.installedAt },
      latest,
      available: Boolean(latest && latest !== current.sha),
      error: check ? checked.error : null,
      lastUpdate,
    };
  }

  /** Starts the update. The setup script stops this server when the new toolkit is ready, and starts it again. */
  function start({ busy }) {
    const current = installed();
    if (!current) throw new QaError(404, 'Updates are only for QA Crew installed by its setup.');
    if (busy) throw new QaError(409, busy);
    const updater = path.join(current.base, 'updater.js');
    // A copy outside the toolkit folder, because the update replaces that folder while the script runs.
    fs.copyFileSync(path.join(current.base, 'toolkit', 'qa-crew-setup', 'setup.js'), updater);
    fs.writeFileSync(path.join(current.base, 'update-status.json'), `${JSON.stringify({ status: 'updating', error: null, at: new Date().toISOString() })}\n`);
    startUpdater([updater, '--base', current.base, '--update', '--server-pid', String(process.pid)], { base: current.base });
    return { ok: true };
  }

  return { info, start };
}

module.exports = { createUpdates, installed, latestCommit };
