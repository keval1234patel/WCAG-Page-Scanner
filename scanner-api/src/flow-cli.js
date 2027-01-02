// =====================================================================
// flow-cli.js
// ---------------------------------------------------------------------
// Run a scripted user flow from the terminal (see flows.js):
//   npm run flow -- demo-menu-dialog                   a flow in flows/
//   npm run flow -- path/to/my-flow.json               a flow file anywhere
//   npm run flow -- main-menu --session myapp          with another saved login
//   npm run flow -- main-menu --add-to 3               also add the results to scan 3 of the
//                                                      same page, as one new scan for the report
//   npm run flow -- --list                             list the flows
// =====================================================================
const { loadFlow, listFlows, runFlow, STEP_RULES } = require('./flows');
const { closeBrowser } = require('./scanner');
const { loadScan } = require('./scan-store');
const { addFlowToScan } = require('./states');

// Prints one line per finished step.
function printStepLine(run, step) {
  const label = step.label ? ' "' + step.label + '"' : step.selector ? ' ' + step.selector : step.detail ? ' ' + step.detail : '';
  let result = step.status.toUpperCase();
  if (step.scanNumber) result = 'scan ' + step.scanNumber + ': ' + step.errors + ' errors, ' + step.warnings + ' to review';
  if (step.passed !== undefined) result = step.passed ? 'PASS' : 'FAIL';
  if (step.status === 'failed') result = 'FAILED: ' + step.error;
  console.log('  ' + String(step.step).padStart(2) + '. ' + step.action + label + '  ->  ' + result);
}

// Prints the result of the whole run.
function printSummary(run) {
  console.log('\n' + '='.repeat(60));
  console.log('Flow "' + run.flowName + '" ' + run.status.toUpperCase() + ' (' + run.flowRunId + ')' + (run.session ? ' with session "' + run.session + '"' : ''));
  if (run.error) console.log('Error: ' + run.error);
  if (run.failureScreenshot) console.log('Picture of the page when it failed: ' + run.failureScreenshot);
  console.log(run.totals.scans + ' states scanned: ' + run.totals.errors + ' errors, ' + run.totals.warnings + ' to review. ' +
    run.checks.length + ' keyboard/behaviour checks, ' + run.totals.checksFailed + ' failed.');
  for (const check of run.checks.filter(item => !item.passed)) {
    console.log('  FAILED CHECK (step ' + check.step + (check.ruleId ? ', WCAG ' + check.ruleId : '') + '): ' + check.message);
  }
  const scans = run.steps.filter(step => step.scanNumber);
  if (scans.length) {
    console.log('\nScans (use the numbers with the agents):');
    for (const step of scans) console.log('  scan ' + String(step.scanNumber).padEnd(5) + step.label);
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--list')) {
    const flows = listFlows();
    if (flows.length === 0) console.log('No flows yet. Add a JSON file to scanner-api/flows/ (see flows/demo-menu-dialog.json).');
    for (const flow of flows) {
      console.log(flow.error ? flow.name + ' | BROKEN: ' + flow.error
        : flow.name + ' | ' + flow.steps + ' steps, ' + flow.scans + ' scans | ' + flow.startUrl + (flow.description ? ' | ' + flow.description : ''));
    }
    return;
  }

  // Options that are followed by a value. An option without its value is a mistake.
  const OPTIONS_WITH_VALUE = ['--session', '--add-to'];
  const readOption = name => (args.includes(name) ? args[args.indexOf(name) + 1] || '' : undefined);
  const session = readOption('--session');
  const addToScan = readOption('--add-to');
  const target = args.find((arg, index) => !arg.startsWith('--') && !OPTIONS_WITH_VALUE.includes(args[index - 1]));
  const isMissingValue = [session, addToScan].some(value => value !== undefined && (!value || value.startsWith('--')));
  if (!target || isMissingValue) {
    console.log('Usage: npm run flow -- <flow name | file.json> [--session <name>] [--add-to <scan number>]\n       npm run flow -- --list');
    console.log('Step actions: ' + Object.keys(STEP_RULES).join(', '));
    process.exitCode = 1;
    return;
  }

  try {
    const flow = loadFlow(target, { allowPath: true });
    if (addToScan) loadScan(addToScan); // a wrong number must stop us before the long part
    console.log('Flow "' + flow.name + '": ' + flow.steps.length + ' steps from ' + flow.startUrl + '\n');
    const run = await runFlow(flow, { session, onProgress: (live, step) => step && printStepLine(live, step) });
    printSummary(run);
    if (addToScan) {
      const combined = addFlowToScan(addToScan, run);
      const addedCount = combined.findings.length - combined.combinedFrom.lastId;
      console.log('\nAdded to scan ' + addToScan + ' as new scan ' + combined.scanNumber + ': ' + addedCount + ' extra findings from menus and popups, ' +
        combined.findings.length + ' in total. Use scan ' + combined.scanNumber + ' with the agents.');
    }
    if (run.status !== 'done') process.exitCode = 1;
  } catch (error) {
    // Bad flow file, unknown session, or no browser found.
    console.error('Flow failed: ' + error.message);
    process.exitCode = 1;
  } finally {
    await closeBrowser(); // otherwise Chrome keeps the process alive
  }
}

main();
