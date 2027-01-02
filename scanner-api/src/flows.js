// =====================================================================
// flows.js
// ---------------------------------------------------------------------
// Scripted user flows: open a page, do what a person would do (open a
// menu, open a dialog, fill a form…) and scan the page at chosen moments.
// This finds problems in content that is hidden until someone interacts:
// menus, dialogs, tabs, accordions, error messages, later form steps.
//
// A flow is a JSON file in scanner-api/flows/, e.g. flows/main-menu.json:
//   {
//     "name": "main-menu",                      same as the file name
//     "description": "Open the menu and the newsletter dialog",
//     "startUrl": "https://myapp.com/account",
//     "session": "myapp",                       optional saved login
//     "steps": [
//       { "action": "scan", "label": "Page, nothing open" },
//       { "action": "click", "selector": "#menu-button" },
//       { "action": "waitFor", "selector": "#main-menu" },
//       { "action": "scan", "label": "Menu open", "scope": "#main-menu" },
//       { "action": "press", "key": "Escape" },
//       { "action": "expectHidden", "selector": "#main-menu", "message": "Escape closes the menu" }
//     ]
//   }
// The steps and their options are listed in STEP_RULES below.
//
// Flows do exactly what their steps say, including clicking buttons that
// change data. Run them against a test account on a test environment.
// Typed text can come from environment variables: "text": "${env:MY_VAR}",
// so passwords never need to be written in a flow file.
// =====================================================================
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {
  openTab, normaliseUrl, checkCurrentPage, enrichFindings, summariseFindings, isSamePage,
  UserInputError, SessionExpiredError, VIEWPORT, openAddressInTab
} = require('./scanner');
const { saveScan, RESULTS_FOLDER } = require('./scan-store');

// Where flow files are kept, and where flow results are saved.
const FLOWS_FOLDER = process.env.SCAN_FLOWS_FOLDER || path.join(__dirname, '..', 'flows');
const FLOW_RUNS_FOLDER = path.join(RESULTS_FOLDER, '_flows');

// Longest piece of HTML saved with a failed check.
const MAX_SNIPPET_LENGTH = 300;

// Flow names: letters, digits and dashes (also used as file names).
const FLOW_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,59}$/i;

// Flow run ids look like "flow-20261231-031500-ab12".
const FLOW_RUN_ID_PATTERN = /^flow-\d{8}-\d{6}-[0-9a-f]{4}$/;

// How long one step may wait for an element, unless the step says otherwise.
const DEFAULT_STEP_TIMEOUT_MS = 10000;
const MAX_STEP_TIMEOUT_MS = 60000;

// Pause after each action, so menus and dialogs can finish opening.
const STEP_SETTLE_MS = 400;

// Longest pause a "wait" step may ask for, and the most steps in one flow.
const MAX_WAIT_MS = 30000;
const MAX_STEPS = 200;

// What each step needs. "required" fields must be non-empty text.
const STEP_RULES = {
  goto:         { required: ['url'],              about: 'open another page (may be relative to the current one)' },
  click:        { required: ['selector'],         about: 'click an element' },
  type:         { required: ['selector', 'text'], about: 'type text into a field ("clear": true empties it first)' },
  select:       { required: ['selector', 'value'], about: 'choose an option in a <select>' },
  press:        { required: ['key'],              about: 'press a key, e.g. "Escape", "Tab", "Enter", "ArrowDown"' },
  hover:        { required: ['selector'],         about: 'move the mouse over an element' },
  focus:        { required: ['selector'],         about: 'give an element keyboard focus' },
  waitFor:      { required: ['selector'],         about: 'wait until an element is "visible" (default), "hidden" or "attached"' },
  wait:         { required: [],                   about: 'wait a number of milliseconds ("ms")' },
  scan:         { required: ['label'],            about: 'check the page as it is now ("scope": only inside this element)' },
  expectFocusIn: { required: ['selector'],        about: 'check that keyboard focus is inside an element (default rule 2.4.3)' },
  expectVisible: { required: ['selector'],        about: 'check that an element is visible' },
  expectHidden:  { required: ['selector'],        about: 'check that an element is hidden (e.g. after pressing Escape)' }
};

// -------------------------------------------------------------------
// Reading and checking flow files
// -------------------------------------------------------------------

// Checks a flow and throws a friendly error that names the bad step.
function validateFlow(flow) {
  if (!flow || typeof flow !== 'object') throw new UserInputError('A flow must be a JSON object.');
  if (!FLOW_NAME_PATTERN.test(String(flow.name || ''))) throw new UserInputError('The flow needs a "name" of letters, digits and dashes.');
  if (typeof flow.startUrl !== 'string') throw new UserInputError('Flow "' + flow.name + '" needs a "startUrl".');
  normaliseUrl(flow.startUrl); // throws on a bad address
  if (flow.session !== undefined && flow.session !== null && typeof flow.session !== 'string') {
    throw new UserInputError('Flow "' + flow.name + '": "session" must be the name of a saved login.');
  }
  if (!Array.isArray(flow.steps) || flow.steps.length === 0) throw new UserInputError('Flow "' + flow.name + '" needs a list of "steps".');
  if (flow.steps.length > MAX_STEPS) throw new UserInputError('Flow "' + flow.name + '" has more than ' + MAX_STEPS + ' steps.');

  flow.steps.forEach((step, index) => {
    const where = 'Flow "' + flow.name + '", step ' + (index + 1) + ': ';
    const rule = step && STEP_RULES[step.action];
    if (!rule) throw new UserInputError(where + 'unknown action "' + (step && step.action) + '". Use one of: ' + Object.keys(STEP_RULES).join(', ') + '.');
    for (const field of rule.required) {
      if (typeof step[field] !== 'string' || step[field] === '') throw new UserInputError(where + '"' + step.action + '" needs "' + field + '" (text).');
    }
    if (step.action === 'wait' && !(Number.isInteger(step.ms) && step.ms >= 0 && step.ms <= MAX_WAIT_MS)) {
      throw new UserInputError(where + '"wait" needs "ms" from 0 to ' + MAX_WAIT_MS + '.');
    }
    if (step.timeoutMs !== undefined && !(Number.isInteger(step.timeoutMs) && step.timeoutMs > 0 && step.timeoutMs <= MAX_STEP_TIMEOUT_MS)) {
      throw new UserInputError(where + '"timeoutMs" must be from 1 to ' + MAX_STEP_TIMEOUT_MS + '.');
    }
    if (step.action === 'waitFor' && step.state !== undefined && !['visible', 'hidden', 'attached'].includes(step.state)) {
      throw new UserInputError(where + '"state" must be "visible", "hidden" or "attached".');
    }
    if (step.scope !== undefined && (typeof step.scope !== 'string' || step.scope === '')) {
      throw new UserInputError(where + '"scope" must be a CSS selector.');
    }
  });
  return flow;
}

// Loads a flow by name (from the flows folder), or by file path when
// allowPath is true (the terminal may run a flow file from anywhere).
function loadFlow(nameOrPath, { allowPath = false } = {}) {
  let file;
  if (FLOW_NAME_PATTERN.test(String(nameOrPath))) {
    file = path.join(FLOWS_FOLDER, nameOrPath + '.json');
  } else if (allowPath && String(nameOrPath).endsWith('.json')) {
    file = path.resolve(nameOrPath);
  } else {
    throw new UserInputError('"' + nameOrPath + '" is not a flow name.');
  }
  if (!fs.existsSync(file)) throw new UserInputError('There is no flow "' + nameOrPath + '" (looked for ' + file + ').');
  let flow;
  try {
    flow = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new UserInputError('The flow file ' + file + ' is not valid JSON: ' + error.message);
  }
  return validateFlow(flow);
}

// Lists the flows in the flows folder (short facts only).
function listFlows() {
  if (!fs.existsSync(FLOWS_FOLDER)) return [];
  return fs.readdirSync(FLOWS_FOLDER)
    .filter(fileName => fileName.endsWith('.json') && FLOW_NAME_PATTERN.test(fileName.slice(0, -5)))
    .map(fileName => {
      try {
        const flow = loadFlow(fileName.slice(0, -5));
        return {
          name: flow.name, description: flow.description || '', startUrl: flow.startUrl, session: flow.session || null,
          steps: flow.steps.length, scans: flow.steps.filter(step => step.action === 'scan').length
        };
      } catch (error) {
        return { name: fileName.slice(0, -5), error: error.message }; // shown, so a broken file is noticed
      }
    })
    .sort((first, second) => first.name.localeCompare(second.name));
}

// -------------------------------------------------------------------
// Saving flow results
// -------------------------------------------------------------------

function makeFlowRunId() {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  return 'flow-' + stamp + '-' + crypto.randomBytes(2).toString('hex');
}

function saveFlowRun(run) {
  fs.mkdirSync(FLOW_RUNS_FOLDER, { recursive: true });
  fs.writeFileSync(path.join(FLOW_RUNS_FOLDER, run.flowRunId + '.json'), JSON.stringify(run, null, 2));
}

function loadFlowRun(flowRunId) {
  if (!FLOW_RUN_ID_PATTERN.test(String(flowRunId))) throw new UserInputError('"' + flowRunId + '" is not a flow run id.');
  const file = path.join(FLOW_RUNS_FOLDER, flowRunId + '.json');
  if (!fs.existsSync(file)) throw new UserInputError('There is no saved flow run "' + flowRunId + '".');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// -------------------------------------------------------------------
// Doing the steps
// -------------------------------------------------------------------

// Replaces ${env:NAME} with the environment variable NAME, so secrets
// stay out of flow files. A missing variable stops the flow with a clear message.
function fillInEnvironment(text) {
  return text.replace(/\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, (match, name) => {
    if (process.env[name] === undefined) throw new UserInputError('The environment variable ' + name + ' is not set (used in a "type" step).');
    return process.env[name];
  });
}

// True when the element is shown on screen (not display:none, not hidden, has a size).
function isShownInPage(element) {
  if (!element) return false;
  if (typeof element.checkVisibility === 'function' && !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
  const box = element.getBoundingClientRect();
  return box.width > 0 || box.height > 0;
}

// Opens a page and waits for it to settle, like the scanner does.
// Keeps the HTTP status and any loading note in context, for the next scans.
async function openAddress(page, url, context) {
  const { session } = context;
  const { response, note } = await openAddressInTab(page, url);
  // Sent to the login page = the saved login has run out.
  if (session && session.loginUrl && isSamePage(page.url(), session.loginUrl) && !isSamePage(url, session.loginUrl)) {
    throw new SessionExpiredError('Session "' + session.name + '" has expired: the page redirected to the login page. ' +
      'Log in again with: npm run login -- ' + session.loginUrl + ' --name ' + session.name);
  }
  context.httpStatus = response ? response.status() : null;
  context.loadNote = note;
}

// The steps before step number stepNumber that are needed to get there again.
// Going to the start page again is a fresh start, so everything before it can
// go. Scans and checks only look, so they can go too. But a menu that was seen
// open must be open again, so a passed "expectVisible" becomes a "waitFor".
function getReplaySteps(flow, run, stepNumber) {
  const steps = flow.steps.slice(0, stepNumber - 1).map((step, index) => (
    step.action === 'expectVisible' && run.steps[index].passed ? { action: 'waitFor', selector: step.selector } : step));
  const freshStart = steps.findLastIndex(step => step.action === 'goto' && new URL(step.url, flow.startUrl).href === new URL(flow.startUrl).href);
  return steps.slice(freshStart + 1).filter(step => step.action !== 'scan' && !step.action.startsWith('expect'));
}

// Checks the page as it is now and saves the result as a normal scan.
// With a scope, only findings inside that element are kept.
async function scanCurrentState(page, step, context) {
  const startedAt = Date.now();
  if (step.scope) {
    await page.waitForSelector(step.scope, { visible: true, timeout: step.timeoutMs || DEFAULT_STEP_TIMEOUT_MS });
  }
  const pageResult = await checkCurrentPage(page);
  let rawFindings = pageResult.findings;
  const notes = [...(context.loadNote ? [context.loadNote] : []), ...pageResult.notes];

  if (step.scope) {
    // Keep a finding only if its element is inside the scope element.
    // Page-wide findings (no element, e.g. the page title) are left out.
    const selectors = rawFindings.map(finding => finding.selector);
    const inside = await page.evaluate((scopeSelector, findingSelectors) => {
      const scopeElement = document.querySelector(scopeSelector);
      return findingSelectors.map(selector => {
        if (!selector || !scopeElement) return false;
        try {
          const element = document.querySelector(selector);
          return !!element && scopeElement.contains(element);
        } catch (error) {
          return false; // a selector the browser cannot read
        }
      });
    }, step.scope, selectors);
    rawFindings = rawFindings.filter((finding, index) => inside[index]);
    notes.unshift('Only problems inside "' + step.scope + '" are listed. Page-wide checks (title, language, zoom) are left out.');
  }

  const findings = enrichFindings(rawFindings);
  const report = {
    requestedUrl: context.flow.startUrl,
    finalUrl: page.url(),
    httpStatus: context.httpStatus,
    pageTitle: await page.title(),
    scannedAt: new Date(startedAt).toISOString(),
    durationMs: Date.now() - startedAt,
    standard: 'WCAG 2.2',
    targetLevel: 'AA',
    session: context.session ? { name: context.session.name, savedAt: context.session.savedAt } : null,
    // Which flow and step this state comes from, so it can be found again.
    // The steps before it are kept too, so states.js can open the same state again.
    flow: {
      name: context.flow.name, flowRunId: context.run.flowRunId, step: context.stepNumber, label: step.label, scope: step.scope || null,
      startUrl: context.flow.startUrl,
      steps: getReplaySteps(context.flow, context.run, context.stepNumber)
    },
    summary: summariseFindings(findings),
    checksRun: pageResult.checksRun,
    notes,
    findings
  };
  return saveScan(report);
}

// Does one step. Returns facts to store with the step (e.g. a scan number).
async function doStep(page, step, context) {
  const timeout = step.timeoutMs || DEFAULT_STEP_TIMEOUT_MS;
  const settle = () => new Promise(resolve => setTimeout(resolve, STEP_SETTLE_MS));

  switch (step.action) {
    case 'goto': {
      const url = normaliseUrl(new URL(step.url, page.url()).href);
      await openAddress(page, url, context);
      return {};
    }
    case 'click':
      await page.waitForSelector(step.selector, { visible: true, timeout });
      await page.click(step.selector);
      await settle();
      return {};
    case 'type':
      await page.waitForSelector(step.selector, { visible: true, timeout });
      if (step.clear) await page.$eval(step.selector, element => { element.value = ''; });
      await page.type(step.selector, fillInEnvironment(step.text));
      return {};
    case 'select':
      await page.waitForSelector(step.selector, { visible: true, timeout });
      await page.select(step.selector, step.value);
      await settle();
      return {};
    case 'press':
      await page.keyboard.press(step.key);
      await settle();
      return {};
    case 'hover':
      await page.waitForSelector(step.selector, { visible: true, timeout });
      await page.hover(step.selector);
      await settle();
      return {};
    case 'focus':
      await page.waitForSelector(step.selector, { timeout });
      await page.focus(step.selector);
      await settle();
      return {};
    case 'waitFor': {
      const state = step.state || 'visible';
      await page.waitForSelector(step.selector, { timeout, visible: state === 'visible', hidden: state === 'hidden' });
      return {};
    }
    case 'wait':
      await new Promise(resolve => setTimeout(resolve, step.ms));
      return {};
    case 'scan': {
      const saved = await scanCurrentState(page, step, context);
      return { scanNumber: saved.scanNumber, errors: saved.summary.errors, warnings: saved.summary.warnings };
    }
    case 'expectFocusIn': {
      const passed = await page.evaluate(selector => {
        const container = document.querySelector(selector);
        return !!container && !!document.activeElement && container.contains(document.activeElement);
      }, step.selector);
      return recordCheck(page, context, step, passed, '2.4.3',
        'Keyboard focus should be inside ' + step.selector + ' (for a dialog: move focus into it when it opens).');
    }
    case 'expectVisible':
    case 'expectHidden': {
      const shown = await page.$eval(step.selector, isShownInPage).catch(() => false); // missing element = not shown
      const wantShown = step.action === 'expectVisible';
      return recordCheck(page, context, step, shown === wantShown, null,
        step.selector + ' should be ' + (wantShown ? 'visible' : 'hidden') + ' at this point.');
    }
    default:
      throw new UserInputError('Unknown action "' + step.action + '".'); // validateFlow stops this earlier
  }
}

// Records the result of an expect step. A failed expectation does not
// stop the flow: it is a finding about the page, not a broken script.
async function recordCheck(page, context, step, passed, defaultRuleId, defaultMessage) {
  const check = {
    step: context.stepNumber,
    action: step.action,
    selector: step.selector,
    ruleId: step.ruleId || defaultRuleId,
    message: step.message || defaultMessage,
    passed,
    // Where it was and what the element looked like, for the report.
    pageUrl: page.url(),
    snippet: await page.$eval(step.selector, (element, length) => element.outerHTML.slice(0, length), MAX_SNIPPET_LENGTH).catch(() => '')
  };
  context.run.checks.push(check);
  return { passed };
}

// -------------------------------------------------------------------
// Running a flow
// -------------------------------------------------------------------

// Runs a flow from start to end and returns its result.
// options: { session (overrides the flow's), onProgress(run, step) }
// Throws at once for bad input (unknown session); a step that cannot be
// done (element not found…) ends the run with status "failed" instead.
async function runFlow(flow, options = {}) {
  validateFlow(flow);
  const sessionName = options.session || flow.session || undefined;
  const { page, session, close } = await openTab(sessionName); // throws for an unknown session

  const run = {
    flowRunId: makeFlowRunId(),
    flowName: flow.name,
    description: flow.description || '',
    startUrl: flow.startUrl,
    session: session ? session.name : null,
    flow,                         // the steps as they were, because the file can change later
    startedAt: new Date().toISOString(),
    finishedAt: null,
    status: 'running',            // running → done | failed
    error: null,
    failureScreenshot: null,
    steps: flow.steps.map((step, index) => ({
      step: index + 1, action: step.action, label: step.label || null,
      selector: step.selector || step.scope || null,
      // Other facts worth showing: the key pressed, the page opened, the wait.
      detail: step.key ? 'key ' + step.key : step.url || (step.ms !== undefined ? step.ms + ' ms' : null),
      status: 'waiting'
    })),
    checks: [],
    totals: { scans: 0, errors: 0, warnings: 0, checksFailed: 0 }
  };
  const context = { flow, run, session, httpStatus: null, stepNumber: 0 };
  const report = step => { saveFlowRun(run); if (options.onProgress) options.onProgress(run, step); };

  try {
    await page.setViewport(VIEWPORT);
    await page.setBypassCSP(true); // the checks must be able to run (see scanner.js)
    await openAddress(page, normaliseUrl(flow.startUrl), context);

    for (let index = 0; index < flow.steps.length; index++) {
      const entry = run.steps[index];
      context.stepNumber = index + 1;
      entry.status = 'running';
      try {
        Object.assign(entry, await doStep(page, flow.steps[index], context), { status: 'done' });
        if (entry.scanNumber) {
          run.totals.scans++;
          run.totals.errors += entry.errors;
          run.totals.warnings += entry.warnings;
        }
        if (entry.passed === false) run.totals.checksFailed++;
      } catch (error) {
        entry.status = 'failed';
        entry.error = describeStepError(error, flow.steps[index]);
        throw error;
      } finally {
        report(entry);
      }
    }
    run.status = 'done';
  } catch (error) {
    run.status = 'failed';
    const failed = run.steps.find(step => step.status === 'failed');
    run.error = failed ? 'Step ' + failed.step + ' (' + failed.action + ') failed: ' + failed.error : error.message;
    for (const step of run.steps) if (step.status === 'waiting') step.status = 'skipped';
    // A picture of the page at the moment it failed helps to fix the selector.
    try {
      const pictureFile = path.join(FLOW_RUNS_FOLDER, run.flowRunId + '-failure.png');
      fs.mkdirSync(FLOW_RUNS_FOLDER, { recursive: true });
      await page.screenshot({ path: pictureFile });
      run.failureScreenshot = pictureFile;
    } catch (pictureError) {
      // The page may be gone; the error message is still saved.
    }
  } finally {
    run.finishedAt = new Date().toISOString();
    report(null);
    await close();
  }
  return run;
}

// Turns Puppeteer's error messages into something a tester can act on.
function describeStepError(error, step) {
  if (error && error.name === 'TimeoutError') {
    return 'gave up waiting for "' + (step.selector || step.scope) + '" after ' + (step.timeoutMs || DEFAULT_STEP_TIMEOUT_MS) +
      ' ms. Check the selector, or add a "waitFor" step or a longer "timeoutMs".';
  }
  return error.message;
}

module.exports = {
  FLOWS_FOLDER, STEP_RULES, validateFlow, loadFlow, listFlows, runFlow, loadFlowRun, doStep, getReplaySteps, FLOW_NAME_PATTERN
};
