// =====================================================================
// crawler.js
// ---------------------------------------------------------------------
// Scans a whole site: starts at one page, scans it, follows its links to
// other pages of the same site, scans those, and so on.
//
// Safety rules (a logged-in crawler could otherwise change real data):
//   - it only follows plain links (<a href>), like a person opening them;
//     it never clicks buttons, never submits forms, never runs actions;
//   - it stays on the start page's site (same origin);
//   - it skips links that look like logout, delete, remove and similar
//     (DEFAULT_EXCLUDE), plus any patterns the user adds;
//   - it skips files (PDF, images, zip…) and the session's login page;
//   - it stops at maxPages and maxDepth, and when the login runs out.
//
// Every page is saved as a normal scan (its own scan number), and the
// crawl itself is saved as scan-results/_crawls/<crawlId>.json.
// =====================================================================
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { scanPage, openSessionContext, normaliseUrl, UserInputError, SessionExpiredError } = require('./scanner');
const { saveScan, RESULTS_FOLDER } = require('./scan-store');

// Folder for crawl summaries.
const CRAWLS_FOLDER = path.join(RESULTS_FOLDER, '_crawls');

// Defaults, and the largest values a user may ask for.
const DEFAULT_SETTINGS = { maxPages: 50, maxDepth: 3, concurrency: 2 };
const SETTING_LIMITS = { maxPages: 500, maxDepth: 10, concurrency: 4 };

// Links whose address contains one of these words are never opened,
// because opening them could log out or change data.
const DEFAULT_EXCLUDE = [
  'logout', 'log-out', 'log_out', 'signout', 'sign-out', 'sign_out', 'logoff', 'log-off',
  'delete', 'remove', 'destroy', 'unsubscribe', 'deactivate', 'cancel'
];

// Links to files, not web pages: never opened.
const FILE_EXTENSIONS = new Set([
  'pdf', 'zip', 'rar', '7z', 'gz', 'tar', 'exe', 'msi', 'dmg', 'apk',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'csv', 'txt', 'xml', 'json', 'rss',
  'jpg', 'jpeg', 'png', 'gif', 'svg', 'webp', 'ico', 'bmp',
  'mp3', 'mp4', 'wav', 'avi', 'mov', 'webm', 'ogg'
]);

// A crawl id that is valid but has no saved crawl (the API answers 404).
class CrawlNotFoundError extends UserInputError {}

// Crawl ids look like "crawl-20261231-031500-ab12" (checked before use as a file name).
const CRAWL_ID_PATTERN = /^crawl-\d{8}-\d{6}-[0-9a-f]{4}$/;

// -------------------------------------------------------------------
// Settings and link rules
// -------------------------------------------------------------------

// Reads one whole-number setting, with a default and an upper limit.
function readNumberSetting(value, name) {
  if (value === undefined || value === null || value === '') return DEFAULT_SETTINGS[name];
  const number = Number(value);
  if (!Number.isInteger(number) || number < (name === 'maxDepth' ? 0 : 1) || number > SETTING_LIMITS[name]) {
    throw new UserInputError(name + ' must be a whole number from ' + (name === 'maxDepth' ? 0 : 1) + ' to ' + SETTING_LIMITS[name] + '.');
  }
  return number;
}

// Checks and fills in the crawl settings.
function readSettings(options) {
  const extra = Array.isArray(options.exclude) ? options.exclude : (options.exclude ? [options.exclude] : []);
  const userExclude = extra.map(pattern => String(pattern).trim().toLowerCase()).filter(Boolean);
  return {
    maxPages: readNumberSetting(options.maxPages, 'maxPages'),
    maxDepth: readNumberSetting(options.maxDepth, 'maxDepth'),
    concurrency: readNumberSetting(options.concurrency, 'concurrency'),
    exclude: [...new Set([...DEFAULT_EXCLUDE, ...userExclude])]
  };
}

// Cleans up a link so the same page is not scanned twice:
// "#section" parts are dropped, except app routes like "#/settings".
function cleanLink(url) {
  const parsed = new URL(url);
  if (!parsed.hash.startsWith('#/') && !parsed.hash.startsWith('#!')) parsed.hash = '';
  return parsed.href;
}

// Decides what to do with one link found on a page.
// Returns 'follow', or the reason it is skipped.
function classifyLink(href, startOrigin, settings, loginUrl) {
  let parsed;
  try {
    parsed = new URL(href);
  } catch (error) {
    return 'invalid';
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) return 'notWebPage';   // mailto:, tel:, javascript:
  if (parsed.origin !== startOrigin) return 'offSite';
  const extension = (parsed.pathname.split('.').pop() || '').toLowerCase();
  if (parsed.pathname.includes('.') && FILE_EXTENSIONS.has(extension)) return 'file';
  let address = parsed.pathname + parsed.search + parsed.hash;
  try { address = decodeURIComponent(address); } catch (error) { /* keep it encoded */ }
  if (settings.exclude.some(pattern => address.toLowerCase().includes(pattern))) return 'excluded';
  if (loginUrl && cleanLink(href).split('?')[0] === cleanLink(loginUrl).split('?')[0]) return 'loginPage';
  return 'follow';
}

// -------------------------------------------------------------------
// Saving crawl summaries
// -------------------------------------------------------------------

// A new crawl id from the current time, e.g. "crawl-20261231-031500-ab12".
function makeCrawlId() {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  return 'crawl-' + stamp + '-' + crypto.randomBytes(2).toString('hex');
}

// Writes the crawl summary (after every page, so progress is never lost).
function saveCrawl(crawl) {
  fs.mkdirSync(CRAWLS_FOLDER, { recursive: true });
  const file = path.join(CRAWLS_FOLDER, crawl.crawlId + '.json');
  fs.writeFileSync(file, JSON.stringify(crawl, null, 2));
  return file;
}

// Reads a saved crawl summary. A crawl still marked "running" that is not
// running in this program was cut off (e.g. the server was stopped).
function loadCrawl(crawlId) {
  if (!CRAWL_ID_PATTERN.test(String(crawlId))) throw new UserInputError('"' + crawlId + '" is not a crawl id.');
  const file = path.join(CRAWLS_FOLDER, crawlId + '.json');
  if (!fs.existsSync(file)) throw new CrawlNotFoundError('There is no saved crawl called "' + crawlId + '".');
  const crawl = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (crawl.status === 'running') {
    crawl.status = 'stopped';
    crawl.stopReason = crawl.stopReason || 'The crawl was cut off (the program stopped before it finished).';
  }
  return crawl;
}

// Lists saved crawls, newest first (short facts only).
function listCrawls() {
  if (!fs.existsSync(CRAWLS_FOLDER)) return [];
  return fs.readdirSync(CRAWLS_FOLDER)
    .filter(name => CRAWL_ID_PATTERN.test(name.replace(/\.json$/, '')))
    .map(name => {
      try {
        const { crawlId, startUrl, session, startedAt, status, totals } = loadCrawl(name.replace(/\.json$/, ''));
        return { crawlId, startUrl, session, startedAt, status, totals };
      } catch (error) {
        return null; // damaged file: skip it
      }
    })
    .filter(Boolean)
    .sort((first, second) => second.startedAt.localeCompare(first.startedAt));
}

// -------------------------------------------------------------------
// The crawl
// -------------------------------------------------------------------

// Adds one page's findings to the crawl-wide counts.
function addToTotals(crawl, report) {
  crawl.totals.errors += report.summary.errors;
  crawl.totals.warnings += report.summary.warnings;
  const perRule = new Map(crawl.topRules.map(rule => [rule.ruleId, rule]));
  const rulesOnThisPage = new Set();
  for (const finding of report.findings) {
    if (!perRule.has(finding.ruleId)) {
      perRule.set(finding.ruleId, { ruleId: finding.ruleId, name: finding.rule.name, level: finding.rule.level, findings: 0, pages: 0 });
    }
    perRule.get(finding.ruleId).findings++;
    rulesOnThisPage.add(finding.ruleId);
  }
  for (const ruleId of rulesOnThisPage) perRule.get(ruleId).pages++;
  // Rules on the most pages first: fixing a shared template fixes them all.
  crawl.topRules = [...perRule.values()].sort((first, second) => second.pages - first.pages || second.findings - first.findings);
}

// Checks the settings, opens the login (if any) and starts the crawl.
// Throws at once for bad input (bad URL, unknown session, bad settings).
// Returns { crawl, done, stop }:
//   crawl = the live summary (updated as pages finish)
//   done  = a Promise that resolves with the summary when the crawl ends
//   stop  = call it to finish the pages being scanned and then stop
// options: { session, maxPages, maxDepth, concurrency, exclude: [..], onProgress(crawl, page) }
async function startCrawl(rawUrl, options = {}) {
  const startUrl = cleanLink(normaliseUrl(rawUrl));
  const settings = readSettings(options);
  const startOrigin = new URL(startUrl).origin;

  // One shared login for the whole crawl, so renewed cookies are kept.
  const shared = options.session ? await openSessionContext(options.session) : null;
  const loginUrl = shared ? shared.session.loginUrl : null;

  const crawl = {
    crawlId: makeCrawlId(),
    startUrl,
    session: shared ? shared.session.name : null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    status: 'running',            // running → done | stopped | failed
    stopReason: null,
    settings,
    totals: { pagesScanned: 0, pagesFailed: 0, errors: 0, warnings: 0 },
    skippedLinks: { excluded: 0, offSite: 0, file: 0, notWebPage: 0, loginPage: 0, notScanned: 0, invalid: 0 },
    excludedExamples: [],         // a few skipped-for-safety links, so the user can check the rules
    topRules: [],
    pages: []
  };

  const queue = [{ url: startUrl, depth: 0, foundOn: null }];
  const seen = new Set([startUrl]);       // every address already queued or scanned
  const scannedUrls = new Set();          // final addresses (after redirects) already scanned
  let started = 0;                        // pages taken from the queue
  let stopRequested = false;
  const progress = page => {
    saveCrawl(crawl);
    if (options.onProgress) options.onProgress(crawl, page);
  };

  // Scans one page, records it, and queues its links.
  async function scanOne(item) {
    const entry = { url: item.url, depth: item.depth, foundOn: item.foundOn, status: 'scanning' };
    crawl.pages.push(entry);
    try {
      const report = await scanPage(item.url, { sharedSession: shared, collectLinks: true });
      const { links, ...reportToSave } = report;
      entry.finalUrl = report.finalUrl;
      entry.httpStatus = report.httpStatus;

      // A redirect to another site (e.g. a single sign-on page) is not part of this site.
      if (new URL(report.finalUrl).origin !== startOrigin) {
        entry.status = 'skipped';
        entry.error = 'Redirected to another site: ' + report.finalUrl;
        return;
      }
      // A redirect to a page that was already scanned: do not scan it twice.
      const finalUrl = cleanLink(report.finalUrl);
      if (scannedUrls.has(finalUrl)) {
        entry.status = 'skipped';
        entry.error = 'Redirected to a page already scanned: ' + report.finalUrl;
        return;
      }
      scannedUrls.add(finalUrl);
      seen.add(finalUrl); // links to the final address are not queued again

      const saved = saveScan({ ...reportToSave, crawlId: crawl.crawlId });
      Object.assign(entry, {
        status: 'scanned', scanNumber: saved.scanNumber, title: report.pageTitle,
        errors: report.summary.errors, warnings: report.summary.warnings
      });
      crawl.totals.pagesScanned++;
      addToTotals(crawl, report);

      // Follow links, unless this page is as deep as allowed or an error page.
      const isErrorPage = report.httpStatus && report.httpStatus >= 400;
      if (item.depth >= settings.maxDepth || isErrorPage) return;
      for (const href of links) {
        const verdict = classifyLink(href, startOrigin, settings, loginUrl);
        if (verdict !== 'follow') {
          crawl.skippedLinks[verdict]++;
          if (verdict === 'excluded' && crawl.excludedExamples.length < 10 && !crawl.excludedExamples.includes(href)) {
            crawl.excludedExamples.push(href);
          }
          continue;
        }
        const link = cleanLink(href);
        if (seen.has(link)) continue;
        seen.add(link);
        queue.push({ url: link, depth: item.depth + 1, foundOn: item.url });
      }
    } catch (error) {
      entry.status = 'failed';
      entry.error = error.message;
      crawl.totals.pagesFailed++;
      // The login ran out: every next page would fail too, so stop.
      if (error instanceof SessionExpiredError) {
        stopRequested = true;
        crawl.stopReason = error.message;
      }
    } finally {
      progress(entry);
    }
  }

  // Runs up to "concurrency" scans at a time until the queue is empty,
  // the page limit is reached, or a stop was asked for.
  async function run() {
    const running = new Set();
    try {
      for (;;) {
        while (!stopRequested && queue.length && running.size < settings.concurrency && started < settings.maxPages) {
          const job = scanOne(queue.shift()).finally(() => running.delete(job));
          running.add(job);
          started++;
        }
        if (running.size === 0) break;
        await Promise.race(running);
      }
      crawl.skippedLinks.notScanned += queue.length; // found but not scanned (page limit or stop)
      crawl.status = stopRequested ? 'stopped' : 'done';
      if (stopRequested && !crawl.stopReason) crawl.stopReason = 'Stopped by the user.';
    } catch (error) {
      crawl.status = 'failed';
      crawl.stopReason = 'The crawl failed unexpectedly: ' + error.message;
    } finally {
      await Promise.allSettled([...running]);
      if (shared) await shared.close();
      crawl.finishedAt = new Date().toISOString();
      progress(null);
    }
    return crawl;
  }

  saveCrawl(crawl);
  const done = run();
  return { crawl, done, stop: () => { stopRequested = true; } };
}

module.exports = { startCrawl, loadCrawl, CrawlNotFoundError, listCrawls, classifyLink, cleanLink, readSettings, DEFAULT_EXCLUDE, DEFAULT_SETTINGS, SETTING_LIMITS };
