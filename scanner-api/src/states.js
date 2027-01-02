// =====================================================================
// states.js
// ---------------------------------------------------------------------
// Problems inside menus and popups only exist after someone opened them.
// A "state" is the page after the steps of a user flow (see flows.js), for
// example "Language popup open". This file:
//   1. adds the results of a flow to a normal scan, so one report covers the
//      whole page (npm run flow -- <flow> --add-to <scan>), and
//   2. opens a state again, for inspect.js and fix-report.js.
//
// A finding from a flow has "stateStep": the number of its step. The list
// "states" in the scan says how to get there. A finding from a failed
// keyboard check also has "check": the expect step to try again.
// =====================================================================
const { openAddressInTab, isSamePage, enrichFindings, summariseFindings } = require('./scanner');
const { saveScan, loadScan } = require('./scan-store');
const { doStep, getReplaySteps } = require('./flows');

// Steps that only wait. The page counts as untouched until another step comes.
const WAITING_ACTIONS = ['wait', 'waitFor'];

// ---------------------------------------------------------------------
// Adding the results of a flow to a normal scan
// ---------------------------------------------------------------------

// What a check is about in plain words: the label of the scan step for the same
// element. Null when the flow has no such step.
function getLabelOfElement(flow, selector) {
  const scanStep = flow.steps.find(step => step.action === 'scan' && step.scope === selector);
  return scanStep ? scanStep.label : null;
}

// Adds everything a flow run found to an earlier scan of the same page, and
// saves the result as a new scan. The findings of the earlier scan keep their
// id numbers, so its review.md and fixes.json stay useful.
function addFlowToScan(scanNumber, run) {
  const { report: base } = loadScan(scanNumber);
  if (run.status !== 'done') throw new Error('The flow did not finish, so its results were not added to scan ' + scanNumber + '.');
  if (base.states || base.flow) throw new Error('Scan ' + scanNumber + ' already has results of a flow. Use the normal scan of the page.');
  if (!isSamePage(base.finalUrl, run.startUrl) && !isSamePage(base.requestedUrl, run.startUrl)) {
    throw new Error('Scan ' + scanNumber + ' is about ' + base.finalUrl + ', but the flow starts at ' + run.startUrl + '.');
  }
  if ((base.session ? base.session.name : null) !== run.session) throw new Error('The scan and the flow must use the same saved login.');

  const makeKey = finding => finding.ruleId + ' ' + finding.selector;
  const knownKeys = new Set(base.findings.map(makeKey));
  const notes = [...base.notes];
  const states = [];
  const added = [];

  // Problems inside an open menu or popup. A problem that the page also has
  // with everything closed is already in the list, so it is not counted twice.
  for (const step of run.steps.filter(item => item.scanNumber)) {
    const { report } = loadScan(step.scanNumber);
    if (!isSamePage(report.finalUrl, base.finalUrl)) {
      notes.push('"' + step.label + '" is another page (' + report.finalUrl + '), so it is not in this scan.');
      continue;
    }
    states.push({ step: step.step, label: step.label, scope: report.flow.scope, startUrl: run.startUrl, steps: report.flow.steps });
    for (const finding of report.findings.filter(item => !knownKeys.has(makeKey(item)))) {
      knownKeys.add(makeKey(finding));
      added.push({ ...finding, stateStep: step.step });
    }
  }

  // Failed keyboard checks, such as "Escape should close the menu".
  for (const check of run.checks.filter(item => !item.passed)) {
    if (!check.ruleId || !isSamePage(check.pageUrl, base.finalUrl)) {
      notes.push('This failed check has no WCAG rule or is about another page, so it is not in the findings: ' + check.message);
      continue;
    }
    states.push({ step: check.step, label: getLabelOfElement(run.flow, check.selector), scope: null, startUrl: run.startUrl, steps: getReplaySteps(run.flow, run, check.step) });
    added.push({
      ruleId: check.ruleId, type: 'error', message: check.message, selector: check.selector, snippet: check.snippet,
      stateStep: check.step, check: { action: check.action, selector: check.selector }
    });
  }

  const { scanNumber: baseNumber, siteName, pageName, ...rest } = base; // the new scan gets its own number
  const findings = [...base.findings, ...enrichFindings(added).map((finding, index) => ({ ...finding, id: base.findings.length + index + 1 }))];
  return saveScan({
    ...rest, findings, notes, states,
    summary: summariseFindings(findings),
    combinedFrom: { scanNumber: baseNumber, lastId: base.findings.length, flowRunId: run.flowRunId, flowName: run.flowName }
  });
}

// ---------------------------------------------------------------------
// Opening a state again
// ---------------------------------------------------------------------

// The state a finding belongs to, or null when it is visible without any steps.
function getState(report, finding) {
  if (finding.stateStep) return report.states.find(state => state.step === finding.stateStep);
  // A single scan made by a flow: all its findings belong to the same state.
  if (report.flow && report.flow.steps) return report.flow;
  return null;
}

// Opens the page and repeats the steps that lead to the state.
// onUntouched runs after the page has loaded and before the first real action.
async function openState(page, state, session, onUntouched = async () => {}) {
  const context = { session, run: { checks: [] }, stepNumber: 0 };
  await openAddressInTab(page, state.startUrl);
  let isUntouched = true;
  for (const step of state.steps) {
    if (isUntouched && !WAITING_ACTIONS.includes(step.action)) {
      await onUntouched();
      isUntouched = false;
    }
    try {
      await doStep(page, step, context);
    } catch (error) {
      throw new Error('Could not open "' + (state.label || 'this part') + '" again. Step "' + step.action + ' ' +
        (step.selector || step.key || step.url || '') + '" failed: ' + error.message);
    }
    if (step.action === 'goto') isUntouched = true; // a new page, so start over
  }
  if (isUntouched) await onUntouched();
}

// Does the failed keyboard check of a finding again. True = it passes now.
async function passesCheck(page, finding) {
  const { passed } = await doStep(page, finding.check, { run: { checks: [] }, stepNumber: 0 });
  return passed;
}

module.exports = { addFlowToScan, getState, openState, passesCheck };
