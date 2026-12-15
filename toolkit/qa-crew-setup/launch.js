#!/usr/bin/env node
// What the QA Crew icon runs: starts the QA server if it is not running yet (never a second one), then opens the
// QA page in the browser. The server runs hidden in the background and stops by itself after hours of no use.
//
// Usage: node launch.js --base <QA Crew folder> [--no-open]
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const START_WAIT_MS = 30 * 1000;

function option(name) {
  const index = process.argv.indexOf(name);
  return index === -1 ? null : process.argv[index + 1] || null;
}

const port = (() => {
  const value = Number.parseInt(process.env.DEVCREW_OFFICE_PORT || '', 10);
  return value > 0 && value < 65536 ? value : 4317;
})();
const pageUrl = `http://localhost:${port}/qa`;

/** The PATH every QA Crew process needs: its own Node.js (and npm) first, then Claude Code. */
function qaEnv(base) {
  const claudeDir = path.join(os.homedir(), '.local', 'bin');
  const extra = [path.dirname(process.execPath), claudeDir].filter((dir) => fs.existsSync(dir));
  const key = Object.keys(process.env).find((name) => name.toUpperCase() === 'PATH') || 'PATH';
  return { ...process.env, [key]: [...extra, process.env[key] || ''].join(path.delimiter), QA_CREW_HOME: base };
}

function isRunning() {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/health', headers: { Host: `127.0.0.1:${port}` }, timeout: 1500 }, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve(res.statusCode === 200 && body.includes('devcrew-office')));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
  });
}

/** A message box, for when something went wrong and there is no page to show it on. */
function notify(message) {
  console.error(message);
  const env = { ...process.env, QA_CREW_MESSAGE: message };
  if (process.platform === 'win32') {
    spawnSync('powershell.exe', ['-NoProfile', '-Command', "Add-Type -AssemblyName PresentationFramework; [void][System.Windows.MessageBox]::Show($env:QA_CREW_MESSAGE, 'QA Crew')"], { env, windowsHide: true });
  } else if (process.platform === 'darwin') {
    spawnSync('osascript', ['-e', 'display dialog (system attribute "QA_CREW_MESSAGE") with title "QA Crew" buttons {"OK"} default button "OK"'], { env });
  }
}

/** Starts the QA server hidden in the background, with its output in logs/server.log. */
function startServer(base, server, workspace) {
  const log = fs.openSync(path.join(base, 'logs', 'server.log'), 'a');
  fs.writeSync(log, `\n--- ${new Date().toISOString()} starting the QA server\n`);
  const child = spawn(process.execPath, [server], { cwd: workspace, detached: true, stdio: ['ignore', log, log], windowsHide: true, env: qaEnv(base) });
  child.unref();
  fs.closeSync(log);
  return child;
}

function openPage() {
  const [command, args] =
    process.platform === 'win32' ? ['rundll32.exe', ['url.dll,FileProtocolHandler', pageUrl]] : process.platform === 'darwin' ? ['open', [pageUrl]] : ['xdg-open', [pageUrl]];
  spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

async function main() {
  const base = path.resolve(option('--base') || process.env.QA_CREW_HOME || '.');
  const server = path.join(base, 'toolkit', 'editions', 'qa-crew', 'office', 'server.js');
  const workspace = path.join(base, 'workspace');

  if (!(await isRunning())) {
    if (!fs.existsSync(server)) {
      notify(`QA Crew is not set up completely (${server} is missing). Run the QA Crew setup again.`);
      process.exit(1);
    }
    fs.mkdirSync(path.join(base, 'logs'), { recursive: true });
    fs.mkdirSync(workspace, { recursive: true });
    // A server that finds the port still taken (an old one still closing) exits at once: start it again then.
    let child = startServer(base, server, workspace);
    let starts = 1;
    let running = false;
    for (let waited = 0; waited < START_WAIT_MS && !running; waited += 500) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      running = child.exitCode === null && (await isRunning());
      if (child.exitCode !== null && starts < 5 && !(await isRunning())) {
        child = startServer(base, server, workspace);
        starts += 1;
      } else if (child.exitCode !== null) {
        running = await isRunning();
      }
    }
    if (!running) {
      notify(`QA Crew could not start. Another program may be using port ${port}. Restart the computer and try again; if it still fails, send ${path.join(base, 'logs', 'server.log')} to whoever set up QA Crew.`);
      process.exit(1);
    }
  }
  if (!process.argv.includes('--no-open')) openPage();
}

if (require.main === module) {
  main().catch((error) => {
    notify(`QA Crew could not start: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { qaEnv, isRunning, pageUrl };
