// =====================================================================
// server.js
// ---------------------------------------------------------------------
// A small web server (Express) that the Angular app talks to.
//
//   POST /api/scan   body: { "url": "https://example.com", "session": "myapp" }
//                    → runs the scan, saves it under a scan number and
//                      returns the report as JSON. "session" is optional:
//                      the name of a login saved with "npm run login".
//   GET  /api/sessions → the saved logins: names, sites and dates only,
//                      never cookie values
//   POST /api/crawl  body: { "url", "session"?, "maxPages"?, "maxDepth"?, "exclude"?: [..] }
//                    → starts scanning the whole site in the background and
//                      answers at once (202) with the crawl and its crawlId
//   GET  /api/crawls        → saved crawls, newest first
//   GET  /api/crawls/:id    → one crawl with its progress (ask again to follow it)
//   POST /api/crawls/:id/stop → finish the pages being scanned, then stop
//   GET  /api/scans/:number → one saved scan report (e.g. a page of a crawl)
//   GET  /api/flows         → the user flows in scanner-api/flows/
//   POST /api/flows/:name/run  body: { "session"? } → runs the flow and
//                      answers with its result when it is finished
//   GET  /api/flow-runs/:id → one saved flow result
//   POST /api/report/pdf  body: a report from /api/scan
//                    → the same report as a downloadable PDF file
//   GET  /api/health → "ok", to check the server is running
//   GET  /test-pages/… → sample pages with known problems, for testing
// =====================================================================
const path = require('path');
const express = require('express');
const cors = require('cors');
const { scanPage, closeBrowser, UserInputError } = require('./scanner');
const { saveScan, loadScan } = require('./scan-store');
const { startCrawl, loadCrawl, listCrawls, CrawlNotFoundError } = require('./crawler');
const { listFlows, loadFlow, runFlow, loadFlowRun } = require('./flows');
const { listSessions } = require('./session-store');
const { createPdfFromReport, buildPdfFileName, isValidReport } = require('./pdf-report');

// Port the server listens on (can be changed with the PORT variable).
const PORT = Number(process.env.PORT) || 3000;

// Only the Angular dev server may call this API from a browser.
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || 'http://localhost:4200';

// Largest scan request we accept: a URL never needs more than this.
const MAX_SCAN_BODY_SIZE = '10kb';

// Largest report we accept for PDF export. A report with hundreds of
// findings and HTML snippets is a few hundred KB, so 5 MB leaves room.
const MAX_REPORT_BODY_SIZE = '5mb';

const app = express();

// Allow the Angular app (a different port = different "origin") to call us.
app.use(cors({ origin: ALLOWED_ORIGIN }));

// Read JSON request bodies into req.body. Each route gets its own size
// limit, so only the PDF route accepts large bodies.
const readSmallJson = express.json({ limit: MAX_SCAN_BODY_SIZE });
const readReportJson = express.json({ limit: MAX_REPORT_BODY_SIZE });

// Serve the sample test pages, e.g. http://localhost:3000/test-pages/bad-page.html
app.use('/test-pages', express.static(path.join(__dirname, '..', 'test-pages')));

// Health check: lets the UI show "server offline" if this fails.
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

// The saved logins, so the UI can offer them. Only names, sites and
// dates are sent: cookie values stay on this computer.
app.get('/api/sessions', (req, res) => {
  res.json(listSessions());
});

// Saves a scan. If saving fails (e.g. disk full), the user still gets the
// results on screen, only without a scan number.
function saveScanSafely(report) {
  try {
    return saveScan(report);
  } catch (error) {
    console.error('[scan] could not save the results:', error);
    return { ...report, scanNumber: null, siteName: null, pageName: null };
  }
}

// The main endpoint: scan one page.
app.post('/api/scan', readSmallJson, async (req, res) => {
  const url = req.body && req.body.url;
  const session = (req.body && req.body.session) || undefined; // optional saved login
  if (session !== undefined && typeof session !== 'string') {
    res.status(400).json({ error: 'The session must be the name of a saved login.' });
    return;
  }
  console.log('[scan] ' + url + (session ? ' (session "' + session + '")' : ''));
  try {
    const report = saveScanSafely(await scanPage(url, { session }));
    console.log('[scan] done: scan ' + report.scanNumber + ', ' + report.summary.total + ' findings in ' + report.durationMs + 'ms');
    res.json(report);
  } catch (error) {
    if (error instanceof UserInputError) {
      // The user's fault (bad URL, page unreachable): explain it.
      res.status(400).json({ error: error.message });
    } else {
      // Our fault (browser crashed, bug): log the details, send a short message.
      console.error('[scan] failed:', error);
      res.status(500).json({ error: 'The scan failed unexpectedly: ' + error.message });
    }
  }
});

// Export endpoint: turns a report (sent back by the UI) into a PDF.
// The UI sends the report it already has, so the page is not scanned
// again and the PDF matches exactly what the user saw.
app.post('/api/report/pdf', readReportJson, async (req, res) => {
  const report = req.body;
  if (!isValidReport(report)) {
    // Not a report from our scanner: explain instead of printing nonsense.
    res.status(400).json({ error: 'The request does not contain a scan report.' });
    return;
  }
  try {
    const pdfBytes = await createPdfFromReport(report);
    console.log('[pdf] ' + report.finalUrl + ': ' + report.findings.length + ' findings, ' + pdfBytes.length + ' bytes');

    // "attachment" makes browsers download the file under this name.
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="' + buildPdfFileName(report) + '"');
    res.send(Buffer.from(pdfBytes));
  } catch (error) {
    // Usually the browser crashed or could not start.
    console.error('[pdf] failed:', error);
    res.status(500).json({ error: 'Could not create the PDF: ' + error.message });
  }
});

// -------------------------------------------------------------------
// Whole-site crawls
// -------------------------------------------------------------------

// Crawls started by this server: crawlId → { crawl, stop }. The live
// summary is read from here; finished crawls are also saved on disk.
const crawlJobs = new Map();

// Most crawls running at the same time: each one keeps Chrome busy.
const MAX_RUNNING_CRAWLS = 2;

// Sends a 400 for the user's mistakes and a 500 for our own failures.
function sendError(res, error, logLabel) {
  if (error instanceof CrawlNotFoundError) {
    res.status(404).json({ error: error.message });
  } else if (error instanceof UserInputError) {
    res.status(400).json({ error: error.message });
  } else {
    console.error('[' + logLabel + '] failed:', error);
    res.status(500).json({ error: 'Something went wrong: ' + error.message });
  }
}

// Starts a crawl in the background and answers straight away.
app.post('/api/crawl', readSmallJson, async (req, res) => {
  const { url, session, maxPages, maxDepth, exclude } = req.body || {};
  if ((session !== undefined && session !== null && session !== '' && typeof session !== 'string') ||
      (exclude !== undefined && !(Array.isArray(exclude) && exclude.every(item => typeof item === 'string')))) {
    res.status(400).json({ error: 'session must be a saved login name and exclude a list of texts.' });
    return;
  }
  const running = [...crawlJobs.values()].filter(job => job.crawl.status === 'running').length;
  if (running >= MAX_RUNNING_CRAWLS) {
    res.status(429).json({ error: 'Already ' + running + ' crawls running. Wait for one to finish or stop it.' });
    return;
  }
  try {
    const job = await startCrawl(url, { session: session || undefined, maxPages, maxDepth, exclude });
    crawlJobs.set(job.crawl.crawlId, job);
    console.log('[crawl] ' + job.crawl.crawlId + ' started at ' + job.crawl.startUrl + (job.crawl.session ? ' (session "' + job.crawl.session + '")' : ''));
    job.done.then(crawl => console.log('[crawl] ' + crawl.crawlId + ' ' + crawl.status + ': ' + crawl.totals.pagesScanned + ' pages'));
    res.status(202).json(job.crawl);
  } catch (error) {
    sendError(res, error, 'crawl');
  }
});

// Lists saved crawls (short facts only).
app.get('/api/crawls', (req, res) => {
  res.json(listCrawls());
});

// One crawl: live from memory while it runs, otherwise from disk.
app.get('/api/crawls/:crawlId', (req, res) => {
  const job = crawlJobs.get(req.params.crawlId);
  if (job) {
    res.json(job.crawl);
    return;
  }
  try {
    res.json(loadCrawl(req.params.crawlId));
  } catch (error) {
    sendError(res, error, 'crawl');
  }
});

// Asks a running crawl to stop after the pages it is scanning now.
app.post('/api/crawls/:crawlId/stop', (req, res) => {
  const job = crawlJobs.get(req.params.crawlId);
  if (!job || job.crawl.status !== 'running') {
    res.status(404).json({ error: 'This crawl is not running.' });
    return;
  }
  job.stop();
  res.json(job.crawl);
});

// One saved scan report, e.g. to open a page of a crawl in the UI.
app.get('/api/scans/:scanNumber', (req, res) => {
  const scanNumber = Number(req.params.scanNumber);
  if (!Number.isInteger(scanNumber) || scanNumber < 1) {
    res.status(400).json({ error: 'A scan number is a whole number.' });
    return;
  }
  try {
    res.json(loadScan(scanNumber).report);
  } catch (error) {
    res.status(404).json({ error: error.message });
  }
});

// -------------------------------------------------------------------
// User flows (menus, dialogs, multi-step forms)
// -------------------------------------------------------------------

// Flows running right now, to keep Chrome from being overloaded.
let runningFlows = 0;
const MAX_RUNNING_FLOWS = 2;

// The flows in the flows folder (names, start pages, step counts).
app.get('/api/flows', (req, res) => {
  res.json(listFlows());
});

// Runs one flow by name and answers when it has finished (flows are
// short: usually seconds). Only flows from the flows folder can be run,
// never steps sent by the browser.
app.post('/api/flows/:name/run', readSmallJson, async (req, res) => {
  const session = req.body && req.body.session;
  if (session !== undefined && session !== null && session !== '' && typeof session !== 'string') {
    res.status(400).json({ error: 'The session must be the name of a saved login.' });
    return;
  }
  if (runningFlows >= MAX_RUNNING_FLOWS) {
    res.status(429).json({ error: 'Already ' + runningFlows + ' flows running. Try again when one has finished.' });
    return;
  }
  runningFlows++;
  try {
    const flow = loadFlow(req.params.name); // a name only: no file paths from the browser
    console.log('[flow] ' + flow.name + (session ? ' (session "' + session + '")' : ''));
    const run = await runFlow(flow, { session: session || undefined });
    console.log('[flow] ' + flow.name + ' ' + run.status + ': ' + run.totals.scans + ' scans, ' + run.totals.checksFailed + ' checks failed');
    res.json(run);
  } catch (error) {
    sendError(res, error, 'flow');
  } finally {
    runningFlows--;
  }
});

// One saved flow result.
app.get('/api/flow-runs/:flowRunId', (req, res) => {
  try {
    res.json(loadFlowRun(req.params.flowRunId));
  } catch (error) {
    res.status(/not a flow run id/.test(error.message) ? 400 : 404).json({ error: error.message });
  }
});

// Start listening for requests.
const server = app.listen(PORT, () => {
  console.log('WCAG Page Scanner API running at http://localhost:' + PORT);
  console.log('Try a test page: http://localhost:' + PORT + '/test-pages/bad-page.html');
});

// When the server is stopped (Ctrl+C), close Chrome too, so no hidden
// browser processes are left running.
async function shutDown() {
  console.log('Shutting down…');
  server.close();
  await closeBrowser();
  process.exit(0);
}
process.on('SIGINT', shutDown);
process.on('SIGTERM', shutDown);
