// =====================================================================
// cli.js
// ---------------------------------------------------------------------
// Scan a page from the terminal, without the web UI:
//   npm run scan -- https://example.com
//   npm run scan -- https://example.com --json   (full JSON report)
//   npm run scan -- https://myapp.com/account --session myapp
//                       (logged in, with a session saved by "npm run login")
// =====================================================================
const { scanPage, closeBrowser } = require('./scanner');
const { saveScan } = require('./scan-store');

// Reads the URL and options from the command line and prints the report.
async function main() {
  const args = process.argv.slice(2);
  const sessionIndex = args.indexOf('--session');
  const usesSession = sessionIndex >= 0;
  const sessionName = usesSession ? args[sessionIndex + 1] : undefined;
  // The URL is the first value that is not an option or the session's name.
  const url = args.find((arg, index) => !arg.startsWith('--') && !(usesSession && index === sessionIndex + 1));
  const printJson = args.includes('--json');

  if (!url || (usesSession && (!sessionName || sessionName.startsWith('--')))) {
    console.log('Usage: npm run scan -- <url> [--json] [--session <name>]');
    process.exitCode = 1;
    return;
  }

  try {
    const report = saveScan(await scanPage(url, { session: sessionName })); // saved under a scan number
    if (printJson) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      printReadableReport(report);
    }
  } catch (error) {
    // Bad URL, page not reachable, or no browser found.
    console.error('Scan failed: ' + error.message);
    process.exitCode = 1;
  } finally {
    await closeBrowser(); // otherwise Chrome keeps the process alive
  }
}

// Prints the report as short, readable lines.
function printReadableReport(report) {
  const { summary } = report;
  console.log('\nScan ' + report.scanNumber + ' of ' + report.siteName + ' / ' + report.pageName);
  console.log(report.pageTitle + '  (' + report.finalUrl + ')');
  if (report.session) console.log('Logged in with session "' + report.session.name + '" (saved ' + report.session.savedAt + ')');
  console.log(summary.errors + ' errors, ' + summary.warnings + ' warnings, ' +
    summary.rulesAffected + ' rules affected, ' + report.durationMs + 'ms\n');

  for (const finding of report.findings) {
    const marker = finding.type === 'error' ? 'ERROR' : 'WARN ';
    console.log(marker + ' ' + finding.ruleId + ' ' + finding.rule.name + ' (' + finding.rule.level + ')');
    console.log('      ' + finding.message);
    if (finding.selector) console.log('      at ' + finding.selector);
  }

  // Mention checks that crashed, so a silent gap is never mistaken for a pass.
  for (const check of report.checksRun.filter(item => item.status === 'failed')) {
    console.log('CHECK FAILED: ' + check.label + ' — ' + check.error);
  }
  for (const note of report.notes) console.log('NOTE: ' + note);
}

main();
