// Runs one headless Claude Code call for the QA page: the prompt goes in on stdin (never on the command line,
// where it could reach cmd.exe), the output is collected, and the process is stopped at the deadline.
const { start, killTree } = require('./spawn');

const MAX_OUTPUT = 4 * 1024 * 1024;

/**
 * Resolves { code, output, errors, timedOut } (errors: the end of stderr). onLine receives each stdout line as it arrives (stream-json), and may
 * return true to stop the process early. Rejects only when Claude Code cannot start at all.
 */
async function runClaude({ args, prompt = '', timeoutMs, cwd, env = {}, onChild = () => {}, onLine = null, startProcess = start }) {
  const child = await startProcess('claude', args, { cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  onChild(child);
  let output = '';
  let errors = '';
  let pending = '';
  let timedOut = false;
  let stopped = false;
  child.stdout.on('data', (chunk) => {
    output = (output + chunk).slice(-MAX_OUTPUT);
    if (!onLine || stopped) return;
    pending += chunk;
    const lines = pending.split('\n');
    pending = lines.pop();
    for (const line of lines) {
      if (line.trim() && onLine(line) === true) {
        stopped = true;
        killTree(child);
        break;
      }
    }
  });
  child.stderr.on('data', (chunk) => (errors = (errors + chunk).slice(-4096)));
  child.stdin.on('error', () => {});
  const code = await new Promise((resolve) => {
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
      resolve(null);
    }, timeoutMs);
    child.on('close', (exit) => {
      clearTimeout(timer);
      resolve(exit);
    });
    child.stdin.end(prompt);
  });
  return { code, output, errors, timedOut };
}

/** The last stream-json "result" message in an output, or the single JSON envelope of --output-format json. */
function resultOf(output) {
  const lines = String(output || '').trim().split('\n').reverse();
  for (const line of lines) {
    try {
      const message = JSON.parse(line);
      if (message?.type === 'result' || (message && 'is_error' in message && 'result' in message)) return message;
    } catch {
      // Not a JSON line.
    }
  }
  return null;
}

/** The first {...} object in Claude's answer text: plain JSON, or JSON inside a code fence or prose. */
function jsonIn(answer) {
  const text = String(answer || '');
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first === -1 || last <= first) return null;
  try {
    const parsed = JSON.parse(text.slice(first, last + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

module.exports = { runClaude, resultOf, jsonIn };
