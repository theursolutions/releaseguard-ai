// devcrew QA, top bar: the QA's own Claude account (signed in or "Sign in with Claude") and, for QA Crew installed
// by its setup, "Check for updates". Sign-in runs Claude Code's own login on this computer: Claude opens in the
// browser, the QA signs in with their company seat there, and this page only learns whether they are signed in.
import { closeDialog, confirmDialog, openDialog, $, readPref, toast, writePref } from './qa-ui.js';

const SIGN_IN_POLL_MS = 2000;
const UPDATE_POLL_MS = 3000;
const UPDATE_GIVE_UP_MS = 10 * 60 * 1000;

export function createAccount({ api }) {
  const els = {
    signIn: $('acct-signin'),
    chip: $('acct-chip'),
    chipText: $('acct-text'),
    dialog: $('dlg-claude'),
    wait: $('claude-wait'),
    linkRow: $('claude-link-row'),
    link: $('claude-link'),
    codeForm: $('claude-code-form'),
    code: $('claude-code'),
    codeGo: $('claude-code-go'),
    error: $('claude-error'),
    cancel: $('claude-cancel'),
    updates: $('btn-updates'),
    updating: $('dlg-update'),
    updatingText: $('update-text'),
    updatingSpinner: $('update-spinner'),
    updatingClose: $('update-close'),
  };
  let account = null;
  let pollTimer = null;

  // -------------------------------------------------------------------------------------------
  // Claude account
  // -------------------------------------------------------------------------------------------

  function renderAccount() {
    const known = Boolean(account);
    els.signIn.hidden = !known || !account.installed || account.loggedIn;
    els.chip.hidden = !known || (account.installed && !account.loggedIn);
    if (!known) return;
    if (!account.installed) {
      els.chip.dataset.tone = 'fail';
      els.chipText.textContent = 'Claude Code missing';
      els.chip.title = 'Claude Code is not installed on this computer. Run the QA Crew setup again.';
    } else if (account.loggedIn) {
      els.chip.dataset.tone = 'pass';
      els.chipText.textContent = account.organization ? `Claude · ${account.organization}` : 'Claude · signed in';
      els.chip.title = account.email ? `Signed in to Claude as ${account.email}` : 'Signed in to Claude';
    }
  }

  async function refresh({ fresh = false } = {}) {
    try {
      account = await api('GET', `/api/qa/claude${fresh ? '?fresh=1' : ''}`);
    } catch {
      // The server is restarting or unreachable; the connection pill says so.
    }
    renderAccount();
    return account;
  }

  function showError(message) {
    els.error.hidden = !message;
    els.error.textContent = message || '';
  }

  function renderSignIn() {
    const url = typeof account?.loginUrl === 'string' && account.loginUrl.startsWith('https://') ? account.loginUrl : null;
    els.linkRow.hidden = !url;
    if (url) els.link.href = url;
    els.wait.hidden = !account?.signingIn;
    if (account?.loginError) showError(account.loginError);
  }

  async function follow() {
    clearTimeout(pollTimer);
    if (!els.dialog.open) return;
    await refresh({ fresh: true });
    if (account?.loggedIn) {
      closeDialog(els.dialog);
      toast(account.email ? `Signed in to Claude as ${account.email}.` : 'Signed in to Claude.');
      return;
    }
    renderSignIn();
    if (account?.signingIn) pollTimer = setTimeout(follow, SIGN_IN_POLL_MS);
  }

  els.signIn.addEventListener('click', async () => {
    showError('');
    els.code.value = '';
    els.linkRow.hidden = true;
    els.wait.hidden = false;
    openDialog(els.dialog);
    try {
      account = await api('POST', '/api/qa/claude/login');
    } catch (error) {
      els.wait.hidden = true;
      return showError(error.message);
    }
    renderAccount();
    renderSignIn();
    follow();
  });

  els.codeForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const code = els.code.value.trim();
    if (!code) return els.code.focus();
    els.codeGo.disabled = true;
    showError('');
    try {
      await api('POST', '/api/qa/claude/login/code', { code });
      els.code.value = '';
      follow();
    } catch (error) {
      showError(error.message);
    } finally {
      els.codeGo.disabled = false;
    }
  });

  const cancelSignIn = async () => {
    clearTimeout(pollTimer);
    if (account?.signingIn) await api('DELETE', '/api/qa/claude/login').catch(() => {});
    closeDialog(els.dialog);
    refresh({ fresh: true });
  };
  els.cancel.addEventListener('click', cancelSignIn);
  els.dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    cancelSignIn();
  });

  // -------------------------------------------------------------------------------------------
  // Updates (QA Crew installed by its setup)
  // -------------------------------------------------------------------------------------------

  const short = (sha) => (sha ? sha.slice(0, 7) : 'unknown');

  async function loadUpdates() {
    let info;
    try {
      info = await api('GET', '/api/qa/updates');
    } catch {
      return;
    }
    els.updates.hidden = !info?.managed;
    if (!info?.managed) return;
    els.updates.title = `Installed version ${short(info.current.sha)}`;
    // Tell the QA once how the last update ended.
    const last = info.lastUpdate;
    if (last?.at && readPref('updateSeen') !== last.at && last.status !== 'updating') {
      writePref('updateSeen', last.at);
      if (last.status === 'failed') toast(`The last update didn’t finish: ${last.error || 'unknown error'}`, 'error');
      else toast('QA Crew was updated.');
    }
  }

  function showUpdating(text, { done = false } = {}) {
    els.updatingText.textContent = text;
    els.updatingSpinner.hidden = done;
    els.updatingClose.hidden = !done;
    if (!els.updating.open) openDialog(els.updating);
  }

  async function waitForUpdate(fromSha) {
    const started = Date.now();
    while (Date.now() - started < UPDATE_GIVE_UP_MS) {
      await new Promise((resolve) => setTimeout(resolve, UPDATE_POLL_MS));
      let info;
      try {
        info = await api('GET', '/api/qa/updates');
      } catch {
        continue; // The server is restarting.
      }
      if (info?.lastUpdate?.status === 'failed') {
        if (info.lastUpdate.at) writePref('updateSeen', info.lastUpdate.at);
        return showUpdating(`The update didn’t finish: ${info.lastUpdate.error || 'unknown error'}. QA Crew still works with the version you had.`, { done: true });
      }
      if (info?.lastUpdate?.status === 'done' && info.current?.sha !== fromSha) {
        if (info.lastUpdate.at) writePref('updateSeen', info.lastUpdate.at);
        showUpdating('Updated. Reloading the page…');
        return setTimeout(() => location.reload(), 800);
      }
    }
    return showUpdating('The update is taking longer than expected. Close this page and open QA Crew from its icon again.', { done: true });
  }

  els.updates.addEventListener('click', async () => {
    els.updates.disabled = true;
    const label = els.updates.textContent;
    els.updates.textContent = 'Checking…';
    let info = null;
    try {
      info = await api('GET', '/api/qa/updates?check=1');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      els.updates.disabled = false;
      els.updates.textContent = label;
    }
    if (!info) return;
    if (info.error) return toast(info.error, 'error');
    if (!info.available) return toast(`QA Crew is up to date (version ${short(info.current.sha)}).`);
    const yes = await confirmDialog({
      title: 'Update QA Crew now?',
      body: 'It takes a minute or two, and the page reloads by itself when it is done. Your apps, test cases, test accounts and reports stay as they are.',
      confirm: 'Update now',
    });
    if (!yes) return;
    try {
      await api('POST', '/api/qa/updates');
    } catch (error) {
      return toast(error.message, 'error');
    }
    showUpdating('Updating QA Crew. Please keep this page open; it reloads by itself when the update is done.');
    waitForUpdate(info.current.sha);
  });
  els.updatingClose.addEventListener('click', () => closeDialog(els.updating));
  els.updating.addEventListener('cancel', (event) => {
    if (!els.updatingSpinner.hidden) event.preventDefault();
  });

  window.addEventListener('focus', () => {
    if (!els.dialog.open) refresh();
  });

  return {
    start() {
      refresh();
      loadUpdates();
    },
  };
}
