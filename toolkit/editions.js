#!/usr/bin/env node
// Builds the smaller plugins for people who need only part of devcrew, from devcrew's own files, so a fix
// in plugin/ reaches them too. install.js runs this before every install or update; the output folder
// (editions/) is generated and not committed.
//
//   qa-crew  QA engineers: the QA page (test cases in plain English, test cycles, reports), PRD check and
//            test cases from a PRD. No developer commands, no 3D office, no team coding rules.
//   pm-crew  PMs and BAs: PRD check only.
//
// Usage: node editions.js            builds every edition into editions/
//        node editions.js <name>     builds one

const fs = require('fs');
const path = require('path');

const SOURCE = path.join(__dirname, 'plugin');
const OUTPUT = path.join(__dirname, 'editions');

// The safety hooks every edition keeps: no reading or editing secrets, no destructive commands.
const SAFETY_HOOKS = ['protect-files.js', 'protect-secrets.js', 'guard-bash.js'];

const EDITIONS = {
  'qa-crew': {
    description:
      'Ziba Property QA crew: write test cases in plain English (or from a PRD), run them in real browsers on the QA page at http://localhost:4317/qa, and check PRDs for gaps.',
    keywords: ['qa', 'testing', 'prd'],
    skills: ['prd-check', 'qa-from-prd'],
    agents: ['prd-analyst', 'qa-automation'],
    folders: ['office', 'qa'],
    qaPageOnly: true,
  },
  'pm-crew': {
    description:
      'Ziba Property PM/BA crew: check a PRD or Jira epic for missing flows, unclear rules and contradictions, with a 0-100 readiness score and questions for the PM.',
    keywords: ['prd', 'requirements'],
    skills: ['prd-check'],
    agents: ['prd-analyst'],
    folders: [],
    qaPageOnly: false,
  },
};

// The command that opens the QA page in qa-crew (devcrew's "office" command opens the 3D office instead).
const QA_SKILL = `---
name: qa
description: Open the QA page, where you write test cases in plain English, run them in real browsers and read the reports. Starts it if needed.
disable-model-invocation: true
allowed-tools: Bash(node *)
---

# QA page

1. Make sure the QA server is running. Run:
   \`node "\${CLAUDE_PLUGIN_ROOT}/office/start.js"\`
   It prints the server's address, or the reason it could not start.
2. Tell the user to open **http://localhost:4317/qa** in their browser and bookmark it. That is where they add the app and a test account, paste test cases (one per line, in plain English) and press **Run test cycle**. It runs only on this computer.
3. To write test cases from a PRD instead, they can use **Write them from a PRD** on that page, or type \`/qa-crew:qa-from-prd <app-id> <PRD link or file>\`.
`;

// Served at "/" in qa-crew: there is no 3D office, so the root opens the QA page.
const QA_INDEX = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta http-equiv="refresh" content="0; url=/qa">
  <title>QA crew</title>
</head>
<body>
  <p><a href="/qa">Open the QA page</a></p>
</body>
</html>
`;

function copyDir(from, to, { skip = () => false, transform } = {}) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (skip(entry)) continue;
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(source, target, { skip, transform });
    else if (transform && entry.name.endsWith('.md')) fs.writeFileSync(target, transform(fs.readFileSync(source, 'utf8')));
    else fs.copyFileSync(source, target);
  }
}

/** The safety hooks of devcrew's hooks.json, nothing else (no team rules, no office events, no PHP lint). */
function safetyHooks() {
  const source = JSON.parse(fs.readFileSync(path.join(SOURCE, 'hooks', 'hooks.json'), 'utf8'));
  const usesSafetyHook = (entry) => entry.hooks.some((hook) => SAFETY_HOOKS.some((file) => (hook.args || []).some((arg) => arg.endsWith(`/hooks/${file}`))));
  const preToolUse = (source.hooks.PreToolUse || []).filter(usesSafetyHook);
  if (preToolUse.length !== SAFETY_HOOKS.length) throw new Error(`Expected ${SAFETY_HOOKS.length} safety hooks in plugin/hooks/hooks.json, found ${preToolUse.length}.`);
  return { description: 'Safety guards: no reading or editing secrets, no destructive commands', hooks: { PreToolUse: preToolUse } };
}

/** Builds one edition into <outputDir>/<name> and returns that folder. */
function build(name, outputDir = OUTPUT) {
  const edition = EDITIONS[name];
  if (!edition) throw new Error(`Unknown edition "${name}". Choose one of: ${Object.keys(EDITIONS).join(', ')}.`);
  const out = path.join(outputDir, name);
  fs.rmSync(out, { recursive: true, force: true });

  // Commands are named after the plugin: /devcrew:prd-check becomes /qa-crew:prd-check.
  const rename = (text) => text.replace(/\/devcrew:/g, `/${name}:`);

  const manifest = JSON.parse(fs.readFileSync(path.join(SOURCE, '.claude-plugin', 'plugin.json'), 'utf8'));
  fs.mkdirSync(path.join(out, '.claude-plugin'), { recursive: true });
  fs.writeFileSync(
    path.join(out, '.claude-plugin', 'plugin.json'),
    `${JSON.stringify({ name, version: manifest.version, description: edition.description, author: manifest.author, keywords: edition.keywords }, null, 2)}\n`,
  );

  for (const skill of edition.skills) copyDir(path.join(SOURCE, 'skills', skill), path.join(out, 'skills', skill), { transform: rename });
  fs.mkdirSync(path.join(out, 'agents'), { recursive: true });
  for (const agent of edition.agents) fs.writeFileSync(path.join(out, 'agents', `${agent}.md`), rename(fs.readFileSync(path.join(SOURCE, 'agents', `${agent}.md`), 'utf8')));

  fs.mkdirSync(path.join(out, 'hooks'), { recursive: true });
  for (const file of SAFETY_HOOKS) fs.copyFileSync(path.join(SOURCE, 'hooks', file), path.join(out, 'hooks', file));
  fs.writeFileSync(path.join(out, 'hooks', 'hooks.json'), `${JSON.stringify(safetyHooks(), null, 2)}\n`);

  // Jira and Confluence, for reading PRDs.
  fs.copyFileSync(path.join(SOURCE, '.mcp.json'), path.join(out, '.mcp.json'));

  for (const folder of edition.folders) copyDir(path.join(SOURCE, folder), path.join(out, folder), { skip: (entry) => entry.isDirectory() && entry.name === 'test' });

  if (edition.qaPageOnly) {
    fs.mkdirSync(path.join(out, 'skills', 'qa'), { recursive: true });
    fs.writeFileSync(path.join(out, 'skills', 'qa', 'SKILL.md'), QA_SKILL);
    const publicDir = path.join(out, 'office', 'public');
    fs.writeFileSync(path.join(publicDir, 'index.html'), QA_INDEX);
    // The QA page's "Office" button leads to the 3D office, which this edition does not have.
    const qaPage = path.join(publicDir, 'qa.html');
    const html = fs.readFileSync(qaPage, 'utf8');
    const officeLink = /\n[ \t]*<a class="btn btn-small topbar-link" href="\/">[\s\S]*?<\/a>/;
    if (!officeLink.test(html)) throw new Error('Could not find the "Office" button in office/public/qa.html: update editions.js to match.');
    fs.writeFileSync(qaPage, html.replace(officeLink, ''));
  }
  return out;
}

function buildAll(outputDir = OUTPUT) {
  return Object.keys(EDITIONS).map((name) => build(name, outputDir));
}

module.exports = { EDITIONS, SAFETY_HOOKS, build, buildAll };

if (require.main === module) {
  const name = process.argv[2];
  try {
    const folders = name ? [build(name)] : buildAll();
    for (const folder of folders) console.log(`Built ${path.relative(__dirname, folder)}`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
