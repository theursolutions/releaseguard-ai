// devcrew QA, features and their PRDs: a feature is a module of the app (for example Lead management) with one
// or more PRDs. QA ticks the PRDs to test together and Claude Code writes deep test cases from every QA
// perspective (functional, negative, boundary, roles, security, workflow, cross-PRD and more). QA reviews them
// here and adds the ones to keep. Cases inferred beyond the PRDs, and cases needing test data or a manual step,
// start unticked; cases already in the list can't be added twice. A PRD can also be fetched from Confluence or Jira
// (through the QA's own Atlassian connector) and checked for readiness, with questions for the PM to copy.
import { enc } from './qa-api.js';
import { $, closeDialog, confirmDialog, h, icon, openDialog, pill, plural, toast } from './qa-ui.js';

const POLL_MS = 2500;
const MAX_FILE_BYTES = 200 * 1024;
const CATEGORY_LABELS = {
  functional: 'Functional',
  negative: 'Negative & validation',
  boundary: 'Boundary',
  edge: 'Edge case',
  error: 'Error handling',
  permissions: 'Roles & permissions',
  security: 'Security',
  workflow: 'State & workflow',
  integration: 'Cross-PRD',
  usability: 'Usability & accessibility',
  compatibility: 'Compatibility',
  data: 'Data integrity',
};
const PRIORITY_TONES = { P1: 'fail', P2: 'warn', P3: 'neutral' };
const NEEDS_LABELS = { data: 'Needs test data', manual: 'Manual step' };
const KIND_LABELS = { confluence: 'Confluence', jira: 'Jira', file: 'File', text: 'Pasted' };
const FETCH_HINT = 'Read through the Atlassian connector of your Claude account. It only reads; nothing is changed in Jira or Confluence.';

const sizeOf = (chars) => (chars >= 1024 ? `${Math.round(chars / 1024)} KB` : `${chars} characters`);
const isTicked = (item) => !item.exists && !item.needs && !item.inferred;

export function createFeatures(ctx) {
  const { state, api } = ctx;
  const els = {
    open: $('btn-features'),
    badge: $('features-badge'),
    dialog: $('dlg-features'),
    back: $('feat-back'),
    title: $('feat-title'),
    sub: $('feat-sub'),
    listStep: $('feat-list-step'),
    featureStep: $('feat-feature-step'),
    reviewStep: $('feat-review-step'),
    newForm: $('feat-new'),
    newName: $('feat-new-name'),
    newGo: $('feat-new-go'),
    listError: $('feat-list-error'),
    empty: $('feat-empty'),
    list: $('feat-list'),
    renameForm: $('feat-rename'),
    name: $('feat-name'),
    renameGo: $('feat-rename-go'),
    remove: $('feat-delete'),
    prdCount: $('feat-prd-count'),
    prdSelect: $('feat-prd-select'),
    prdAll: $('feat-prd-all'),
    prdNone: $('feat-prd-none'),
    prdEmpty: $('feat-prd-empty'),
    prdList: $('feat-prd-list'),
    add: $('feat-add'),
    addForm: $('feat-add-form'),
    prdTitle: $('feat-prd-title'),
    prdText: $('feat-prd-text'),
    prdFile: $('feat-prd-file'),
    fetchSource: $('feat-fetch-source'),
    fetchGo: $('feat-fetch-go'),
    fetchSpinner: $('feat-fetch-spinner'),
    fetchLabel: $('feat-fetch-label'),
    fetchHint: $('feat-fetch-hint'),
    addGo: $('feat-add-go'),
    command: $('feat-command'),
    run: $('feat-run'),
    runSpinner: $('feat-run-spinner'),
    runText: $('feat-run-text'),
    error: $('feat-error'),
    source: $('feat-source'),
    filter: $('feat-filter'),
    groups: $('feat-groups'),
    all: $('feat-all'),
    none: $('feat-none'),
    discard: $('feat-discard'),
    generate: $('feat-generate'),
    review: $('feat-review'),
    accept: $('feat-accept'),
  };

  let features = []; // the app's features, from the server
  let featuresFor = null;
  let view = 'list'; // list | feature | review
  let currentId = null;
  let draft = null; // the open feature's draft, or null
  let draftSeen = null; // updatedAt of the draft the ticks were set for
  const picked = new Map(); // feature id → Set of ticked PRD ids
  let chosen = new Set(); // refs of ticked drafts
  let filter = null; // a category, or null for all
  let pollTimer = null;
  let busy = false;
  let fetching = null; // AbortController of the Confluence or Jira fetch in progress
  let openCheck = null; // id of the PRD whose readiness check is shown
  let report = null; // that check, from the server: { prdId, updatedAt, report, text }
  let reportLoading = false;

  const current = () => features.find((item) => item.id === currentId) || null;
  const featureUrl = (featureId = currentId) => `/api/qa/apps/${enc(state.appId)}/features/${enc(featureId)}`;

  function pickedFor(feature) {
    if (!picked.has(feature.id)) picked.set(feature.id, new Set(feature.prds.map((item) => item.id)));
    const ids = new Set(feature.prds.map((item) => item.id));
    const set = picked.get(feature.id);
    for (const id of set) if (!ids.has(id)) set.delete(id);
    return set;
  }

  // -------------------------------------------------------------------------------------------
  // Server
  // -------------------------------------------------------------------------------------------

  /** Reads the app's features. Called when the app or its cases change, when the page gets focus, and while a run is writing. */
  async function check() {
    clearTimeout(pollTimer);
    const appId = state.appId;
    if (!appId) {
      features = [];
      featuresFor = null;
      renderBadge();
      if (els.dialog.open) closeDialog(els.dialog);
      return;
    }
    try {
      const next = await api('GET', `/api/qa/apps/${enc(appId)}/features`);
      if (state.appId !== appId) return;
      if (featuresFor !== appId) showView('list');
      features = Array.isArray(next) ? next : [];
      featuresFor = appId;
    } catch {
      /* The list stays as it was; the next check catches up. */
    }
    if (currentId && !current()) showView('list');
    renderBadge();
    if (els.dialog.open) await loadDraft();
    const working = (item) => item.draft?.status === 'generating' || item.prds.some((prd) => prd.check?.status === 'checking');
    if (features.some(working)) pollTimer = setTimeout(check, POLL_MS);
  }

  /** Reads the open feature's draft and draws the dialog. */
  async function loadDraft() {
    if (view === 'list' || !currentId) return render();
    const featureId = currentId;
    let next = null;
    try {
      next = await api('GET', `${featureUrl(featureId)}/draft`);
    } catch {
      next = draft;
    }
    if (currentId !== featureId) return;
    setDraft(next || null);
    render();
  }

  function setDraft(next) {
    const wasWriting = draft?.status === 'generating';
    draft = next;
    if (draft?.status === 'ready' && draft.updatedAt !== draftSeen) {
      draftSeen = draft.updatedAt;
      chosen = new Set(draft.cases.filter(isTicked).map((item) => item.ref));
      filter = null;
      // Someone watching the run goes straight to the review when it is done.
      if (wasWriting && view === 'feature') view = 'review';
    }
    if (view === 'review' && draft?.status !== 'ready') view = 'feature';
  }

  // -------------------------------------------------------------------------------------------
  // Badge on the cases card
  // -------------------------------------------------------------------------------------------

  function renderBadge() {
    const writing = features.filter((item) => item.draft?.status === 'generating').length;
    const waiting = features.reduce((sum, item) => sum + (item.draft?.status === 'ready' ? item.draft.fresh : 0), 0);
    els.badge.hidden = !writing && !waiting;
    els.badge.textContent = writing ? 'Writing…' : `${waiting} to review`;
  }

  // -------------------------------------------------------------------------------------------
  // Dialog
  // -------------------------------------------------------------------------------------------

  function showView(next, featureId = null) {
    view = next;
    openCheck = null;
    report = null;
    if (next === 'list') {
      currentId = null;
      draft = null;
      draftSeen = null;
    } else if (featureId && featureId !== currentId) {
      currentId = featureId;
      draft = null;
      draftSeen = null;
      const feature = current();
      els.name.value = feature?.name || '';
    }
    showError('');
  }

  function render() {
    const feature = current();
    if (view !== 'list' && !feature) view = 'list';
    els.listStep.hidden = view !== 'list';
    els.featureStep.hidden = view !== 'feature';
    els.reviewStep.hidden = view !== 'review';
    els.back.hidden = view === 'list';
    els.generate.hidden = true;
    els.review.hidden = true;
    els.accept.hidden = true;
    els.discard.hidden = true;
    if (view === 'list') return renderList();
    if (view === 'feature') return renderFeature(feature);
    return renderReview(feature);
  }

  function renderList() {
    els.title.textContent = 'Features & PRDs';
    els.sub.textContent = 'Group the PRDs of each module of the app, then write deep test cases from the PRDs you choose.';
    els.empty.hidden = features.length > 0;
    els.list.replaceChildren(...features.map(featureRow));
  }

  function featureRow(feature) {
    const marks = [pill(plural(feature.prds.length, 'PRD'), 'neutral')];
    const status = feature.draft?.status;
    if (status === 'generating') marks.push(pill('Writing test cases…', 'info'));
    else if (status === 'failed') marks.push(pill('Didn’t work', 'warn'));
    else if (status === 'ready') marks.push(pill(feature.draft.fresh ? `${feature.draft.fresh} to review` : 'Nothing new', 'pass'));
    const button = h(
      'button',
      { type: 'button', class: 'feat-item' },
      h('span', { class: 'feat-item-main' }, h('strong', { class: 'feat-item-name' }, feature.name), h('span', { class: 'case-meta' }, ...marks)),
      icon('chevron'),
    );
    button.addEventListener('click', async () => {
      showView('feature', feature.id);
      await loadDraft();
    });
    return h('li', {}, button);
  }

  function renderFeature(feature) {
    const set = pickedFor(feature);
    const writing = draft?.status === 'generating';
    els.title.textContent = feature.name;
    els.sub.textContent = 'Tick the PRDs to test together. Claude Code reads them all and writes the test cases a professional QA would, from every perspective.';
    if (document.activeElement !== els.name && els.renameGo.hidden) els.name.value = feature.name;
    els.command.textContent = `/devcrew:qa-from-prd ${state.appId} --feature ${feature.id} <link or file>`;

    els.prdCount.textContent = String(feature.prds.length);
    els.prdEmpty.hidden = feature.prds.length > 0;
    els.prdSelect.hidden = feature.prds.length < 2;
    els.prdList.replaceChildren(...feature.prds.map((item) => prdRow(feature, item, set, writing)));
    if (feature.prds.length === 0) els.add.open = true;

    els.runSpinner.hidden = !writing;
    els.run.dataset.status = draft?.status || 'none';
    if (writing) {
      els.runText.textContent = `Claude Code is writing test cases from ${plural(draft.prds.length, 'PRD')}. It can take up to 10 minutes. You can close this window; the cases wait here for you.`;
    } else if (draft?.status === 'ready') {
      const fresh = draft.cases.filter((item) => !item.exists).length;
      els.runText.textContent = fresh ? `${plural(fresh, 'new test case')} ${fresh === 1 ? 'is' : 'are'} ready to review.` : 'Every case written is already in your list.';
    } else {
      els.runText.textContent = '';
    }
    els.run.hidden = !els.runText.textContent;
    if (draft?.status === 'failed') showError(draft.error || 'Writing the test cases didn’t work.');

    els.generate.hidden = writing || feature.prds.length === 0;
    els.generate.textContent = set.size ? `Write test cases from ${plural(set.size, 'PRD')}` : 'Write test cases';
    els.generate.disabled = busy || set.size === 0;
    els.review.hidden = draft?.status !== 'ready';
    els.discard.hidden = !draft;
    els.discard.textContent = writing ? 'Stop' : 'Discard';
  }

  function prdRow(feature, item, set, locked) {
    const id = `feat-prd-${item.id}`;
    const box = h('input', { type: 'checkbox', id, class: 'prd-check' });
    box.checked = set.has(item.id);
    box.disabled = locked;
    box.addEventListener('change', () => {
      if (box.checked) set.add(item.id);
      else set.delete(item.id);
      renderFeature(feature);
    });
    const marks = [pill(KIND_LABELS[item.kind] || 'Pasted', 'neutral'), h('span', { class: 'feat-size' }, sizeOf(item.chars))];
    if (typeof item.url === 'string' && item.url.startsWith('https://')) {
      marks.push(h('a', { href: item.url, target: '_blank', rel: 'noopener noreferrer', class: 'feat-link' }, 'Open', icon('external')));
    }
    const remove = h('button', { type: 'button', class: 'btn btn-icon btn-ghost', 'aria-label': `Remove the PRD ${item.title}`, title: 'Remove this PRD' }, icon('trash'));
    remove.disabled = locked;
    remove.addEventListener('click', () => removePrd(feature, item));
    const main = h('div', { class: 'prd-row-main' }, h('label', { for: id, class: 'prd-text' }, item.title), h('div', { class: 'case-meta' }, ...marks), h('div', { class: 'feat-check-bar' }, ...checkControls(feature, item)));
    if (openCheck === item.id) main.append(checkPanel(item));
    return h('li', { class: 'prd-row' }, box, main, remove);
  }

  // -------------------------------------------------------------------------------------------
  // Readiness check of a PRD
  // -------------------------------------------------------------------------------------------

  function checkControls(feature, item) {
    const check = item.check;
    if (check?.status === 'checking') {
      return [h('span', { class: 'feat-checking', role: 'status' }, h('span', { class: 'spinner spinner-sm', 'aria-hidden': 'true' }), 'Checking readiness… (1 to 3 minutes)')];
    }
    const controls = [];
    if (check?.status === 'done') {
      const open = openCheck === item.id;
      const toggle = h(
        'button',
        { type: 'button', class: 'pill pill-button', dataset: { tone: check.ready ? 'pass' : 'warn' }, 'aria-expanded': String(open), title: open ? 'Hide the check' : 'Show the check' },
        `Readiness ${check.score}/100 · ${check.ready ? 'ready' : 'not ready'}`,
        icon('chevron', open ? 'feat-check-open' : ''),
      );
      toggle.addEventListener('click', () => toggleCheck(item));
      controls.push(toggle);
      if (check.stale) controls.push(pill('The text changed after this check', 'neutral'));
      if (open && check.updatedAt !== report?.updatedAt) loadReport(item);
    } else if (check?.status === 'failed') {
      controls.push(pill('The check didn’t work', 'warn', { title: check.error || '' }));
    }
    const run = h('button', { type: 'button', class: 'btn btn-small btn-ghost btn-link', title: 'Score the PRD out of 100 and list the questions to ask the PM' }, check ? 'Check again' : 'Check readiness');
    run.disabled = busy;
    run.addEventListener('click', () => startCheck(feature, item));
    controls.push(run);
    if (check?.status === 'failed' && check.error) controls.push(h('span', { class: 'feat-check-error' }, check.error));
    return controls;
  }

  async function toggleCheck(item) {
    openCheck = openCheck === item.id ? null : item.id;
    report = null;
    render();
  }

  async function loadReport(item) {
    if (reportLoading) return;
    reportLoading = true;
    const featureId = currentId;
    try {
      const view = await api('GET', `${featureUrl(featureId)}/prds/${enc(item.id)}/check`);
      if (openCheck === item.id && currentId === featureId) {
        report = view ? { prdId: item.id, ...view } : null;
        if (!view) openCheck = null;
      }
    } catch (error) {
      showError(error.message);
      openCheck = null;
    } finally {
      reportLoading = false;
    }
    render();
  }

  function checkPanel(item) {
    const result = report?.prdId === item.id ? report.report : null;
    if (!result) return h('p', { class: 'feat-check-loading' }, 'Loading the check…');
    const list = (title, items, tag = 'ul') => (items.length ? [h('h4', { class: 'feat-check-h' }, title), h(tag, { class: 'feat-check-list' }, ...items)] : []);
    const copy = h('button', { type: 'button', class: 'btn btn-small btn-ghost' }, icon('copy'), 'Copy for the PM');
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(report.text);
        toast('Copied. Paste it into an email, a chat or a Jira comment.');
      } catch {
        toast('Could not copy. Select the text and copy it instead.', 'error');
      }
    });
    return h(
      'div',
      { class: 'feat-check' },
      h('div', { class: 'feat-check-head' }, h('p', { class: 'feat-check-summary' }, result.summary), copy),
      h('table', { class: 'feat-check-areas' }, h('tbody', {}, ...result.areas.map((area) => h('tr', {}, h('th', { scope: 'row' }, area.label), h('td', { class: 'feat-check-points' }, `${area.points}/${area.max}`), h('td', {}, area.why))))),
      ...list('Questions for the PM', result.questions.map((item) => h('li', {}, item.flow ? h('strong', {}, `${item.flow}: `) : null, item.question)), 'ol'),
      ...list('Missing', result.missing.map((text) => h('li', {}, text))),
      ...list('Contradictions', result.contradictions.map((text) => h('li', {}, text))),
      ...list('Vague wording', result.vague.map((text) => h('li', {}, text))),
    );
  }

  function startCheck(feature, item) {
    act(async () => {
      await api('POST', `${featureUrl(feature.id)}/prds/${enc(item.id)}/check`);
      if (openCheck === item.id) report = null;
      // The list now shows the PRD as being checked, which keeps the polling going until the check is done.
      await check();
    });
  }

  function renderReview(feature) {
    const { prds, cases } = draft;
    els.title.textContent = feature.name;
    els.sub.textContent = 'Tick the cases to add. Inferred cases go beyond what the PRDs say, so they start unticked: keep the ones that apply.';
    els.source.replaceChildren(h('span', {}, `${plural(cases.length, 'case')} from `), h('strong', {}, prds.map((item) => item.title).join(', ')));

    const counts = new Map();
    for (const item of cases) counts.set(item.category, (counts.get(item.category) || 0) + 1);
    const chip = (key, label, count) => {
      const button = h('button', { type: 'button', class: 'filter-chip', 'aria-pressed': String(filter === key) }, h('span', {}, label), h('span', { class: 'filter-count' }, String(count)));
      button.addEventListener('click', () => {
        filter = key;
        renderReview(feature);
      });
      return button;
    };
    els.filter.replaceChildren(
      chip(null, 'All', cases.length),
      ...Object.keys(CATEGORY_LABELS)
        .filter((key) => counts.has(key))
        .map((key) => chip(key, CATEGORY_LABELS[key], counts.get(key))),
    );

    const flows = new Map();
    for (const item of visibleCases()) {
      if (!flows.has(item.flow)) flows.set(item.flow, []);
      flows.get(item.flow).push(item);
    }
    const prdTitles = new Map(prds.map((item) => [item.id, item.title]));
    els.groups.replaceChildren(
      ...[...flows.entries()].map(([flow, items]) =>
        h(
          'section',
          { class: 'prd-flow' },
          h('h3', { class: 'prd-flow-title' }, flow, h('span', { class: 'filter-count' }, String(items.length))),
          h('ul', { class: 'prd-list' }, ...items.sort((a, b) => a.priority.localeCompare(b.priority)).map((item) => draftRow(item, prdTitles, prds.length > 1))),
        ),
      ),
    );
    els.discard.hidden = false;
    els.discard.textContent = 'Discard';
    els.accept.hidden = false;
    syncAccept();
  }

  function visibleCases() {
    return draft.cases.filter((item) => !filter || item.category === filter);
  }

  function draftRow(item, prdTitles, showFrom) {
    const id = `feat-case-${item.ref}`;
    const box = h('input', { type: 'checkbox', id, class: 'prd-check' });
    box.checked = chosen.has(item.ref);
    box.disabled = item.exists;
    box.addEventListener('change', () => {
      if (box.checked) chosen.add(item.ref);
      else chosen.delete(item.ref);
      syncAccept();
    });
    const marks = [pill(item.priority, PRIORITY_TONES[item.priority] || 'neutral', { title: 'Priority' }), pill(CATEGORY_LABELS[item.category] || 'Functional', 'neutral')];
    if (item.inferred) marks.push(pill('Inferred, not in the PRDs', 'info'));
    if (item.exists) marks.push(pill('Already a case', 'pass'));
    else if (item.needs) marks.push(pill(NEEDS_LABELS[item.needs], 'warn'));
    const body = h('div', { class: 'prd-row-main' }, h('label', { for: id, class: 'prd-text' }, item.text), h('div', { class: 'case-meta' }, ...marks));
    if (item.note && !item.exists) body.append(h('p', { class: item.inferred && !item.needs ? 'prd-note feat-why' : 'prd-note' }, item.note));
    const from = item.prds.map((prdId) => prdTitles.get(prdId)).filter(Boolean);
    if (showFrom && from.length) body.append(h('p', { class: 'feat-from' }, `From: ${from.join(', ')}`));
    return h('li', { class: 'prd-row', dataset: { exists: String(item.exists) } }, box, body);
  }

  function syncAccept() {
    const count = chosen.size;
    els.accept.textContent = count ? `Add ${plural(count, 'case')}` : 'Add cases';
    els.accept.disabled = count === 0 || busy;
  }

  /** Shows a message under the step the user is on (the list has its own place for it). */
  function showError(message) {
    for (const el of [els.error, els.listError]) {
      el.hidden = true;
      el.textContent = '';
    }
    const target = view === 'list' ? els.listError : els.error;
    target.hidden = !message;
    target.textContent = message || '';
  }

  /** Runs one write at a time and shows its error where the user is. */
  async function act(work) {
    if (busy) return;
    busy = true;
    for (const button of [els.generate, els.accept, els.newGo, els.addGo]) button.disabled = true;
    showError('');
    try {
      await work();
    } catch (error) {
      showError(error.message);
    } finally {
      busy = false;
      els.newGo.disabled = false;
      els.addGo.disabled = false;
      render();
    }
  }

  // -------------------------------------------------------------------------------------------
  // Actions
  // -------------------------------------------------------------------------------------------

  els.open.addEventListener('click', async () => {
    if (!state.appId) return toast('Add or choose an app first.', 'error');
    showError('');
    render();
    openDialog(els.dialog);
    await check();
    if (view === 'list') els.newName.focus();
  });
  for (const button of els.dialog.querySelectorAll('[data-close]')) button.addEventListener('click', () => closeDialog(els.dialog));

  els.back.addEventListener('click', () => {
    if (view === 'review') view = 'feature';
    else showView('list');
    showError('');
    render();
  });

  els.newForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const name = els.newName.value.trim();
    if (!name) {
      showError('Give the feature a name, for example "Lead management".');
      return els.newName.focus();
    }
    act(async () => {
      const feature = await api('POST', `/api/qa/apps/${enc(state.appId)}/features`, { name });
      els.newName.value = '';
      await check();
      showView('feature', feature.id);
      els.add.open = true;
      setTimeout(() => els.prdTitle.focus(), 0);
    });
  });

  els.name.addEventListener('input', () => {
    els.renameGo.hidden = els.name.value.trim() === current()?.name;
  });
  els.renameForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const feature = current();
    if (!feature || els.renameGo.hidden) return;
    act(async () => {
      const updated = await api('PUT', featureUrl(feature.id), { name: els.name.value.trim() });
      els.renameGo.hidden = true;
      els.name.value = updated.name;
      toast('Renamed the feature.');
      await check();
    });
  });

  els.remove.addEventListener('click', async () => {
    const feature = current();
    if (!feature) return;
    const yes = await confirmDialog({
      title: `Delete “${feature.name}”?`,
      body: `Its ${plural(feature.prds.length, 'PRD')} and any cases waiting for review are deleted. Cases already added stay in your list.`,
      confirm: 'Delete feature',
    });
    if (!yes) return;
    act(async () => {
      await api('DELETE', featureUrl(feature.id));
      picked.delete(feature.id);
      showView('list');
      await check();
    });
  });

  els.prdFile.addEventListener('change', async () => {
    const file = els.prdFile.files?.[0];
    els.prdFile.value = '';
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) return showError('That file is bigger than 200 KB. Split it into two PRDs of this feature.');
    if (!/\.(txt|md|markdown)$/i.test(file.name)) return showError('Choose a .txt or .md file. For Confluence, PDF or Word, use /devcrew:qa-from-prd in Claude Code.');
    els.prdText.value = await file.text();
    if (!els.prdTitle.value.trim()) els.prdTitle.value = file.name.replace(/\.(txt|md|markdown)$/i, '');
    els.prdText.dataset.kind = 'file';
    showError('');
  });
  // Typing in a file's text makes it pasted text; a fetched page keeps its link, so a newer version replaces it later.
  els.prdText.addEventListener('input', () => {
    if (els.prdText.dataset.kind === 'file' || !els.prdText.value.trim()) {
      delete els.prdText.dataset.kind;
      delete els.prdText.dataset.url;
    }
  });

  function renderFetch() {
    els.fetchSpinner.hidden = !fetching;
    els.fetchLabel.textContent = fetching ? 'Stop' : 'Fetch';
    els.fetchSource.disabled = Boolean(fetching);
  }

  /** Reads a Confluence page or Jira issue into the form, for QA to check before Add PRD. Pressing again stops it. */
  async function fetchPrd() {
    if (fetching) return fetching.abort();
    const feature = current();
    const source = els.fetchSource.value.trim();
    if (!feature) return;
    if (!source) {
      showError('Paste the Confluence page link, or a Jira key like ZP-1234.');
      return els.fetchSource.focus();
    }
    showError('');
    const controller = new AbortController();
    fetching = controller;
    renderFetch();
    els.fetchHint.textContent = 'Reading it through your Atlassian connector. This can take a minute or two…';
    try {
      const prd = await api('POST', `${featureUrl(feature.id)}/fetch-prd`, { source }, { signal: controller.signal });
      if (currentId !== feature.id) return;
      els.prdTitle.value = prd.title;
      els.prdText.value = prd.text;
      els.prdText.dataset.kind = prd.kind;
      if (prd.url) els.prdText.dataset.url = prd.url;
      else delete els.prdText.dataset.url;
      els.fetchHint.textContent = `Fetched “${prd.title}”. Check the text below, then press Add PRD.`;
      els.prdTitle.focus();
    } catch (error) {
      els.fetchHint.textContent = FETCH_HINT;
      if (error?.name !== 'AbortError') showError(error.message);
    } finally {
      fetching = null;
      renderFetch();
    }
  }

  els.fetchGo.addEventListener('click', fetchPrd);
  els.fetchSource.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    // Enter fetches; it must not submit the Add PRD form around it.
    event.preventDefault();
    fetchPrd();
  });

  els.addForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const feature = current();
    const title = els.prdTitle.value.trim();
    const text = els.prdText.value.trim();
    if (!title) {
      showError('Give the PRD a title, for example its Confluence page name.');
      return els.prdTitle.focus();
    }
    if (text.length < 40) {
      showError('Paste the PRD text, or choose a .txt or .md file.');
      return els.prdText.focus();
    }
    act(async () => {
      const kind = Object.hasOwn(KIND_LABELS, els.prdText.dataset.kind || '') ? els.prdText.dataset.kind : 'text';
      const url = els.prdText.dataset.url || undefined;
      const { prd, replaced } = await api('POST', `${featureUrl(feature.id)}/prds`, { title, text, kind, url });
      // A feature seen before keeps its ticks, plus the new PRD; one not seen yet starts with every PRD ticked.
      picked.get(feature.id)?.add(prd.id);
      els.prdTitle.value = '';
      els.prdText.value = '';
      delete els.prdText.dataset.kind;
      delete els.prdText.dataset.url;
      els.fetchSource.value = '';
      els.fetchHint.textContent = FETCH_HINT;
      // The form stays open with the cursor in the title: a feature usually gets several PRDs in a row.
      toast(replaced ? `Updated “${prd.title}” with the new text.` : `Added “${prd.title}”.`);
      await check();
      els.prdTitle.focus();
    });
  });

  async function removePrd(feature, item) {
    const yes = await confirmDialog({ title: `Remove “${item.title}”?`, body: 'Its text is deleted from this feature. Cases already added from it stay in your list.', confirm: 'Remove PRD' });
    if (!yes) return;
    act(async () => {
      await api('DELETE', `${featureUrl(feature.id)}/prds/${enc(item.id)}`);
      await check();
    });
  }

  els.prdAll.addEventListener('click', () => {
    const feature = current();
    picked.set(feature.id, new Set(feature.prds.map((item) => item.id)));
    render();
  });
  els.prdNone.addEventListener('click', () => {
    picked.set(current().id, new Set());
    render();
  });

  els.generate.addEventListener('click', async () => {
    const feature = current();
    const prdIds = [...pickedFor(feature)];
    if (!prdIds.length) return;
    const waiting = draft?.status === 'ready' ? draft.cases.filter((item) => !item.exists).length : 0;
    if (waiting) {
      const yes = await confirmDialog({ title: 'Write the test cases again?', body: `The ${plural(waiting, 'case')} waiting for review are replaced by the new ones.`, confirm: 'Write again' });
      if (!yes) return;
    }
    act(async () => {
      setDraft(await api('POST', `${featureUrl(feature.id)}/generate`, { prdIds }));
      // The list now shows the feature as writing, which keeps the polling going until the cases are ready.
      await check();
    });
  });

  els.review.addEventListener('click', () => {
    view = 'review';
    render();
  });

  els.all.addEventListener('click', () => {
    for (const item of visibleCases()) if (!item.exists) chosen.add(item.ref);
    render();
  });
  els.none.addEventListener('click', () => {
    for (const item of visibleCases()) chosen.delete(item.ref);
    render();
  });

  els.accept.addEventListener('click', () => {
    const feature = current();
    if (!chosen.size) return;
    act(async () => {
      const created = await api('POST', `${featureUrl(feature.id)}/draft/accept`, { refs: [...chosen] });
      toast(`Added ${plural(created.length, 'test case')}. They are learned on the next test cycle.`);
      setDraft(null);
      view = 'feature';
      // Refreshing the cases also reloads the features (qa.js), so the badge and the list catch up.
      await Promise.all([ctx.refreshCases(), ctx.refreshApps()]);
    });
  });

  els.discard.addEventListener('click', async () => {
    const feature = current();
    if (draft?.status === 'ready') {
      const yes = await confirmDialog({ title: 'Discard these test cases?', body: `The ${plural(draft.cases.length, 'case')} waiting for review are deleted. Your PRDs stay.`, confirm: 'Discard' });
      if (!yes) return;
    }
    act(async () => {
      await api('DELETE', `${featureUrl(feature.id)}/draft`);
      setDraft(null);
      view = 'feature';
      await check();
    });
  });

  window.addEventListener('focus', () => {
    if (state.appId) check();
  });

  return { check };
}
