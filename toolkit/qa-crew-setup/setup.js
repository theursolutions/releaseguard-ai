#!/usr/bin/env node
// QA Crew setup, the part shared by Windows and macOS. setup.ps1 / setup.sh install a private Node.js and Claude Code
// first, then run this with that Node.js. It also runs for updates ("Check for updates" on the QA page), as a copy
// outside the toolkit folder (updater.js), because it replaces that folder.
//
// Everything goes into one folder of this user (--base), with no admin rights:
//   node/        Node.js, private to QA Crew (setup.ps1 / setup.sh)
//   toolkit/     the toolkit from GitHub; replaced as a whole on every update
//   workspace/   the empty folder the qa-crew plugin is installed in, and where the QA server runs
//   logs/        setup, update and server logs
//   version.json the GitHub commit installed
// The QA's own data (apps, test cases, test accounts, reports) is in ~/.devcrew and is never touched.
//
// Usage: node setup.js --base <folder> [--repo owner/name] [--ref main] [--source <local toolkit folder>]
//                      [--update] [--server-pid <pid>] [--no-plugin] [--no-shortcuts] [--no-browser] [--no-start] [--no-open]
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const DEFAULT_REPO = 'theursolutions/releaseguard-ai';
const DEFAULT_REF = 'main';
const REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
const REF = /^[\w./-]{1,100}$/;
const SHA = /^[0-9a-f]{40}$/;
const APP_NAME = 'QA Crew';
const PLUGIN = 'qa-crew';

const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(name);
  return index === -1 ? null : args[index + 1] || null;
};
const flag = (name) => args.includes(name);

const port = (() => {
  const value = Number.parseInt(process.env.DEVCREW_OFFICE_PORT || '', 10);
  return value > 0 && value < 65536 ? value : 4317;
})();

let logFile = null;
function say(message) {
  console.log(`  > ${message}`);
  if (logFile) fs.appendFileSync(logFile, `${new Date().toISOString()} ${message}\n`);
}

class SetupError extends Error {}
const fail = (message) => {
  throw new SetupError(message);
};

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** GET over https, following redirects. Resolves the body as a Buffer, or writes it to a file. */
function download(url, { file = null, accept = null, redirects = 5 } = {}) {
  return new Promise((resolve, reject) => {
    const headers = { 'User-Agent': 'qa-crew-setup', ...(accept ? { Accept: accept } : {}) };
    const req = https.get(url, { headers, timeout: 60 * 1000 }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
        res.resume();
        return resolve(download(new URL(res.headers.location, url).href, { file, accept, redirects: redirects - 1 }));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`${new URL(url).host} answered ${res.statusCode}`));
      }
      if (file) {
        const out = fs.createWriteStream(file);
        res.pipe(out);
        out.on('finish', () => out.close(() => resolve(file)));
        out.on('error', reject);
        res.on('error', reject);
        return undefined;
      }
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
      return undefined;
    });
    req.on('timeout', () => req.destroy(new Error(`${new URL(url).host} did not answer`)));
    req.on('error', reject);
  });
}

/** GET on the local QA server. Resolves { status, body } or null when nothing answers. */
function local(urlPath) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: urlPath, headers: { Host: `127.0.0.1:${port}` }, timeout: 2000 }, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
  });
}

const json = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/** Windows may hold a folder for a moment (antivirus, the indexer, a closing process): try again for a while. */
async function rename(from, to) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return fs.renameSync(from, to);
    } catch (error) {
      if (attempt >= 40 || !['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(error.code)) throw error;
      await sleep(500);
    }
  }
}

function remove(target) {
  fs.rmSync(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}

/** The PATH every QA Crew process needs: this Node.js (and its npm) first, then Claude Code. */
function withPath(base, claude) {
  const key = Object.keys(process.env).find((name) => name.toUpperCase() === 'PATH') || 'PATH';
  const dirs = [path.dirname(process.execPath), claude ? path.dirname(claude) : null].filter(Boolean);
  return { ...process.env, [key]: [...dirs, process.env[key] || ''].join(path.delimiter), QA_CREW_HOME: base };
}

/** Claude Code: on PATH, or where Anthropic's installer puts it (~/.local/bin). */
function findClaude() {
  const name = process.platform === 'win32' ? 'claude.exe' : 'claude';
  const known = path.join(os.homedir(), '.local', 'bin', name);
  if (fs.existsSync(known)) return known;
  const which = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', ['claude'], { encoding: 'utf8', windowsHide: true });
  const found = which.status === 0 ? which.stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean) : null;
  return found || null;
}

// ---------------------------------------------------------------------------------------------
// The toolkit
// ---------------------------------------------------------------------------------------------

function copyToolkit(from, to) {
  const skip = new Set(['editions', 'node_modules', '.git']);
  fs.cpSync(from, to, { recursive: true, filter: (source) => !skip.has(path.basename(source)) || path.resolve(source) === path.resolve(from) });
}

/** The toolkit folder inside an extracted GitHub archive (<repo>-<ref>/toolkit). */
function findToolkit(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(dir, entry.name, 'toolkit');
    if (fs.existsSync(path.join(candidate, 'install.js')) && fs.existsSync(path.join(candidate, 'plugin', '.claude-plugin', 'plugin.json'))) return candidate;
  }
  return null;
}

function tarProgram() {
  if (process.platform !== 'win32') return 'tar';
  // Windows' own bsdtar (Windows 10 1803 and later), not another tar that may be on PATH.
  return path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
}

/** Puts the new toolkit in <base>/toolkit.new. Resolves the GitHub commit, or null for a local source. */
async function fetchToolkit(base, { repo, ref, source }) {
  const target = path.join(base, 'toolkit.new');
  remove(target);
  if (source) {
    say(`Copying the toolkit from ${source}`);
    if (!fs.existsSync(path.join(source, 'install.js'))) fail(`${source} is not the toolkit folder (install.js is missing).`);
    copyToolkit(source, target);
    return null;
  }

  let sha = null;
  try {
    const answer = (await download(`https://api.github.com/repos/${repo}/commits/${encodeURIComponent(ref)}`, { accept: 'application/vnd.github.sha' })).toString('utf8').trim();
    sha = SHA.test(answer) ? answer : null;
  } catch (error) {
    say(`Could not ask GitHub for the latest version (${error.message}); downloading ${ref} anyway.`);
  }
  const downloads = path.join(base, 'download');
  fs.mkdirSync(downloads, { recursive: true });
  const archive = path.join(downloads, 'toolkit.tar.gz');
  const extracted = path.join(downloads, 'toolkit');
  say(`Downloading QA Crew from github.com/${repo} (${sha ? sha.slice(0, 7) : ref})`);
  try {
    await download(`https://codeload.github.com/${repo}/tar.gz/${sha || `refs/heads/${ref}`}`, { file: archive });
  } catch (error) {
    fail(`Could not download QA Crew from GitHub: ${error.message}. Check the internet connection and run setup again.`);
  }
  remove(extracted);
  fs.mkdirSync(extracted, { recursive: true });
  const untar = spawnSync(tarProgram(), ['-xzf', archive, '-C', extracted], { encoding: 'utf8', windowsHide: true });
  if (untar.status !== 0) fail(`Could not unpack the download: ${(untar.stderr || untar.error?.message || '').trim().slice(0, 300)}`);
  const toolkit = findToolkit(extracted);
  if (!toolkit) fail('The download does not contain the toolkit folder.');
  await rename(toolkit, target);
  remove(extracted);
  remove(archive);
  return sha;
}

/** Replaces <base>/toolkit with <base>/toolkit.new, and puts the old one back if that fails. */
async function swapToolkit(base) {
  const current = path.join(base, 'toolkit');
  const fresh = path.join(base, 'toolkit.new');
  const old = path.join(base, 'toolkit.old');
  remove(old);
  if (fs.existsSync(current)) await rename(current, old);
  try {
    await rename(fresh, current);
  } catch (error) {
    if (fs.existsSync(old)) await rename(old, current);
    throw error;
  }
  try {
    remove(old);
  } catch {
    // Removed on the next run.
  }
}

// ---------------------------------------------------------------------------------------------
// The running QA server
// ---------------------------------------------------------------------------------------------

/**
 * Stops the QA server QA Crew started, so the toolkit can be replaced. Only a server that says it runs from this
 * folder is stopped; a test running on it makes setup stop and ask to wait. Resolves true when one was stopped.
 */
async function stopServer(base, { update, serverPid }) {
  const health = await local('/health');
  if (!health || health.status !== 200 || !health.body.includes('devcrew-office')) return false;
  const info = json((await local('/api/qa/updates'))?.body || '') || {};
  const ours = info.managed && typeof info.home === 'string' && path.resolve(info.home) === path.resolve(base);
  const pid = ours && Number.isInteger(info.pid) ? info.pid : update && Number.isInteger(serverPid) ? serverPid : null;
  if (!pid) return false; // Another program's QA server (a developer's devcrew office): it does not run from this folder.

  if (!update) {
    const runs = json((await local('/api/qa/runs'))?.body || '');
    if (Array.isArray(runs) && runs.some((run) => run?.status === 'running')) fail('A test is running on the QA page. Wait for it to finish (or stop it), then run setup again.');
  }
  say('Stopping the QA server for a moment');
  try {
    process.kill(pid);
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
  // Windows ends a process a moment after it is told to: wait until it is gone and the port is free.
  const alive = () => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return error.code === 'EPERM';
    }
  };
  for (let waited = 0; waited < 15000; waited += 300) {
    if (!alive() && !(await local('/health'))) return true;
    await sleep(300);
  }
  fail('The QA server did not stop. Restart the computer and run setup again.');
  return true;
}

function startServer(base, { open }) {
  const launcher = path.join(base, 'toolkit', 'qa-crew-setup', 'launch.js');
  const result = spawnSync(process.execPath, [launcher, '--base', base, ...(open ? [] : ['--no-open'])], { stdio: 'inherit', windowsHide: true, env: withPath(base, findClaude()) });
  return result.status === 0;
}

// ---------------------------------------------------------------------------------------------
// Plugin, test browser, icon
// ---------------------------------------------------------------------------------------------

function installPlugin(base, env) {
  const workspace = path.join(base, 'workspace');
  fs.mkdirSync(workspace, { recursive: true });
  say('Installing the qa-crew plugin in Claude Code');
  const result = spawnSync(process.execPath, [path.join(base, 'toolkit', 'install.js'), workspace, '--plugin', PLUGIN], { cwd: base, env, encoding: 'utf8', windowsHide: true });
  const output = `${result.stdout || ''}${result.stderr || ''}`.trim();
  if (logFile && output) fs.appendFileSync(logFile, `${output}\n`);
  if (result.status !== 0) {
    // The QA page works without the plugin; it only adds /qa-crew commands to Claude Code.
    say('The qa-crew plugin could not be installed in Claude Code (details in logs/setup.log). The QA page works without it.');
    return false;
  }
  // install.js builds the edition the QA server runs from; it must exist even if the plugin step is skipped later.
  return true;
}

function buildEdition(base) {
  const result = spawnSync(process.execPath, [path.join(base, 'toolkit', 'editions.js'), PLUGIN], { cwd: base, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) fail(`Could not build the QA page: ${(result.stderr || result.stdout || '').trim().slice(0, 300)}`);
}

async function installBrowser(base, env) {
  process.env.PATH = env.PATH ?? process.env.PATH;
  for (const [key, value] of Object.entries(env)) if (key.toUpperCase() === 'PATH') process.env[key] = value;
  const runtime = require(path.join(base, 'toolkit', 'editions', PLUGIN, 'qa', 'lib', 'runtime.js'));
  if (runtime.isInstalled()) return;
  say('Installing the test browser (Chromium). This takes a few minutes the first time.');
  await runtime.ensureRuntime((message) => say(message));
}

/** PowerShell single-quoted string: only ' needs doubling. */
const psQuote = (value) => `'${String(value).replace(/'/g, "''")}'`;
/** POSIX shell single-quoted string. */
const shQuote = (value) => `'${String(value).replace(/'/g, "'\\''")}'`;
/** AppleScript string literal. */
const asQuote = (value) => `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

function windowsShortcuts(base) {
  const icon = require(path.join(base, 'toolkit', 'qa-crew-setup', 'icon.js'));
  const iconFile = path.join(base, 'qa-crew.ico');
  fs.writeFileSync(iconFile, icon.ico());
  // A tiny script the shortcut runs hidden; it holds the paths, so the shortcut needs no quoting tricks.
  const script = path.join(base, 'launch.ps1');
  fs.writeFileSync(script, `# Opens QA Crew (made by QA Crew setup).\n& ${psQuote(process.execPath)} ${psQuote(path.join(base, 'toolkit', 'qa-crew-setup', 'launch.js'))} --base ${psQuote(base)}\n`);
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const create = [
    '$ErrorActionPreference = "Stop"',
    '$shell = New-Object -ComObject WScript.Shell',
    '$dirs = if ($env:QC_DIRS) { $env:QC_DIRS -split [IO.Path]::PathSeparator } else { @([Environment]::GetFolderPath("Desktop"), [Environment]::GetFolderPath("Programs")) }',
    'foreach ($dir in $dirs) {',
    '  if (-not $dir) { continue }',
    '  New-Item -ItemType Directory -Force -Path $dir | Out-Null',
    '  $link = $shell.CreateShortcut((Join-Path $dir "QA Crew.lnk"))',
    '  $link.TargetPath = $env:QC_TARGET',
    '  $link.Arguments = $env:QC_ARGS',
    '  $link.WorkingDirectory = $env:QC_BASE',
    '  $link.IconLocation = $env:QC_ICON',
    '  $link.Description = "Open QA Crew: test cases from PRDs, test runs and reports"',
    '  $link.WindowStyle = 7',
    '  $link.Save()',
    '  Write-Output (Join-Path $dir "QA Crew.lnk")',
    '}',
  ].join('\n');
  const env = { ...process.env, QC_TARGET: powershell, QC_ARGS: `-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "${script}"`, QC_BASE: base, QC_ICON: `${iconFile},0`, QC_DIRS: process.env.QA_CREW_SHORTCUT_DIRS || '' };
  const result = spawnSync(powershell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', create], { env, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) fail(`Could not create the QA Crew icon: ${(result.stderr || '').trim().slice(0, 300)}`);
  return result.stdout.split(/\r?\n/).filter(Boolean);
}

function macApp(base) {
  const icon = require(path.join(base, 'toolkit', 'qa-crew-setup', 'icon.js'));
  const appsDir = process.env.QA_CREW_APP_DIR || path.join(os.homedir(), 'Applications');
  const app = path.join(appsDir, `${APP_NAME}.app`);
  const script = path.join(base, 'launch.sh');
  fs.writeFileSync(script, `#!/bin/bash\n# Opens QA Crew (made by QA Crew setup).\nexec ${shQuote(process.execPath)} ${shQuote(path.join(base, 'toolkit', 'qa-crew-setup', 'launch.js'))} --base ${shQuote(base)}\n`, { mode: 0o755 });
  fs.mkdirSync(appsDir, { recursive: true });
  remove(app);
  // An app made here is not quarantined, so macOS opens it without the "downloaded from the internet" warning.
  const result = spawnSync('osacompile', ['-o', app, '-e', `do shell script quoted form of ${asQuote(script)} & " > /dev/null 2>&1 &"`], { encoding: 'utf8' });
  if (result.status !== 0) fail(`Could not create the QA Crew app: ${(result.stderr || result.error?.message || '').trim().slice(0, 300)}`);
  fs.writeFileSync(path.join(app, 'Contents', 'Resources', 'applet.icns'), icon.icns());
  const now = new Date();
  fs.utimesSync(app, now, now); // macOS shows the new icon
  const links = [app];
  const desktop = process.env.QA_CREW_DESKTOP_DIR || path.join(os.homedir(), 'Desktop');
  if (fs.existsSync(desktop)) {
    const link = path.join(desktop, APP_NAME);
    remove(link);
    fs.symlinkSync(app, link);
    links.push(link);
  }
  return links;
}

// ---------------------------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------------------------

async function main() {
  const base = path.resolve(option('--base') || fail('--base is required'));
  const repo = option('--repo') || DEFAULT_REPO;
  const ref = option('--ref') || DEFAULT_REF;
  const source = option('--source') ? path.resolve(option('--source')) : null;
  const update = flag('--update');
  const serverPid = Number.parseInt(option('--server-pid') || '', 10);
  if (!REPO.test(repo) || !REF.test(ref)) fail('--repo must look like owner/name and --ref like main.');

  for (const dir of [base, path.join(base, 'logs'), path.join(base, 'workspace')]) fs.mkdirSync(dir, { recursive: true });
  logFile = path.join(base, 'logs', update ? 'update.log' : 'setup.log');
  fs.appendFileSync(logFile, `\n--- ${new Date().toISOString()} ${update ? 'update' : 'setup'} (${process.platform}, Node.js ${process.version})\n`);
  const statusFile = path.join(base, 'update-status.json');
  const status = (value, error = null) => update && fs.writeFileSync(statusFile, `${JSON.stringify({ status: value, error, at: new Date().toISOString() })}\n`);
  status('updating');

  let stopped = false;
  try {
    const claude = findClaude();
    if (!claude) fail('Claude Code is not installed. Run the QA Crew setup file again; it installs Claude Code first.');
    const env = withPath(base, claude);

    const sha = await fetchToolkit(base, { repo, ref, source });
    stopped = await stopServer(base, { update, serverPid: Number.isInteger(serverPid) ? serverPid : null });
    say('Putting the new version in place');
    await swapToolkit(base);
    buildEdition(base);
    if (!flag('--no-plugin')) installPlugin(base, env);
    if (!flag('--no-browser')) await installBrowser(base, env);

    if (!flag('--no-shortcuts')) {
      say(process.platform === 'darwin' ? 'Adding the QA Crew app' : 'Adding the QA Crew icon');
      const made = process.platform === 'win32' ? windowsShortcuts(base) : process.platform === 'darwin' ? macApp(base) : [];
      for (const item of made) say(`  ${item}`);
    }

    fs.writeFileSync(path.join(base, 'version.json'), `${JSON.stringify({ repo, ref, sha, source: source ? 'local' : 'github', installedAt: new Date().toISOString() }, null, 2)}\n`);
    status('done');

    if (!flag('--no-start')) {
      if (!update) say('Opening QA Crew');
      if (!startServer(base, { open: !update && !flag('--no-open') })) say('QA Crew did not start. Open it from its icon.');
    }
    say(update ? 'Update done.' : 'Done. Open QA Crew from its icon any time.');
  } catch (error) {
    const message = error instanceof SetupError ? error.message : `Something went wrong: ${error.message}`;
    status('failed', message);
    if (logFile) fs.appendFileSync(logFile, `${error.stack || error.message}\n`);
    // An update that had stopped the server starts it again, on whichever version is in place now.
    if (stopped && !flag('--no-start')) startServer(base, { open: false });
    throw new SetupError(message);
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`\n  Setup stopped: ${error.message}`);
    if (logFile) console.error(`  Details: ${logFile}`);
    process.exit(1);
  });
}

module.exports = { findToolkit, swapToolkit, copyToolkit, psQuote, shQuote, asQuote, withPath };
