// =====================================================================
// scanner.js
// ---------------------------------------------------------------------
// The heart of the scanner. It:
//   1. opens the page in a hidden (headless) Chrome window,
//   2. runs browser-checks.js inside that page,
//   3. adds WCAG rule details to each finding and counts them up.
// With a saved session (see login.js), the page is opened logged in.
// =====================================================================
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');
const { getRuleSummary } = require('./rules');
const { loadSession, sessionCoversUrl, SessionError } = require('./session-store');

// -------------------------------------------------------------------
// Settings
// -------------------------------------------------------------------

// Longest time we wait for a page to load (milliseconds) = 30 seconds.
const PAGE_LOAD_TIMEOUT_MS = 30000;

// Extra wait after "load" for late scripts to draw the page = 2 seconds.
const SETTLE_DELAY_MS = 2000;

// Window size the page is shown at: a common laptop screen.
const VIEWPORT = { width: 1280, height: 800 };

// Places where Chrome or Edge are usually installed. The CHROME_PATH
// environment variable can point to a different browser.
const BROWSER_CANDIDATE_PATHS = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium'
].filter(Boolean);

// The in-page checks, read once as text (they are sent into each page).
const BROWSER_CHECKS_SOURCE = fs.readFileSync(path.join(__dirname, 'browser-checks.js'), 'utf8');

// One shared browser for all scans: starting Chrome is slow, opening a
// new tab in it is fast. Holds a Promise so two scans that start at the
// same time do not both launch a browser.
let browserPromise = null;

// -------------------------------------------------------------------
// Browser handling
// -------------------------------------------------------------------

// Returns the first browser path that exists on this computer.
function findBrowserExecutable() {
  const found = BROWSER_CANDIDATE_PATHS.find(candidate => fs.existsSync(candidate));
  if (!found) {
    throw new Error('No Chrome or Edge browser found. Set CHROME_PATH to your browser\'s .exe file.');
  }
  return found;
}

// Starts the shared browser the first time it is needed, and starts a
// new one if the old one crashed or was closed.
async function getBrowser() {
  if (browserPromise) {
    const browser = await browserPromise.catch(() => null);
    if (browser && browser.connected) return browser; // still alive: reuse it
  }
  browserPromise = puppeteer.launch({
    executablePath: findBrowserExecutable(),
    headless: true,
    args: ['--no-first-run', '--no-default-browser-check']
  });
  return browserPromise;
}

// Closes the shared browser (used when the server or CLI stops).
async function closeBrowser() {
  if (!browserPromise) return;
  const browser = await browserPromise.catch(() => null);
  browserPromise = null;
  if (browser) await browser.close().catch(() => {});
}

// -------------------------------------------------------------------
// Input checking
// -------------------------------------------------------------------

// Makes sure the URL is a normal web address before we open it.
// Adds "https://" when the user typed just "example.com".
// Throws an error with a friendly message if it is not usable.
function normaliseUrl(rawUrl) {
  const text = String(rawUrl || '').trim();
  if (!text) throw new UserInputError('Please enter a page URL.');

  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : 'https://' + text;
  let parsed;
  try {
    parsed = new URL(withScheme);
  } catch (error) {
    throw new UserInputError('"' + text + '" is not a valid URL.');
  }

  // Only web pages: no file://, javascript:, chrome:// and so on.
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new UserInputError('Only http:// and https:// pages can be scanned.');
  }
  return parsed.href;
}

// A special error type for mistakes in the user's input, so the API can
// answer with "400 Bad Request" instead of "500 Server Error".
class UserInputError extends Error {}

// The saved login ran out (the page sent us to the login page). A crawl
// stops on this one, because every following page would fail the same way.
class SessionExpiredError extends UserInputError {}

// -------------------------------------------------------------------
// Opening a tab, logged out or with a saved session
// -------------------------------------------------------------------

// Runs inside the page before the website's own scripts: puts back the
// saved localStorage and sessionStorage of this website, so apps that
// keep their login token there (many single-page apps do) see it.
// Values the app has already set are not overwritten.
function restoreStorageInPage(storage) {
  const entry = storage.find(item => item.origin === location.origin);
  if (!entry) return;
  const fill = (store, values) => {
    for (const [key, value] of Object.entries(values || {})) {
      if (store.getItem(key) === null) store.setItem(key, value);
    }
  };
  try {
    fill(localStorage, entry.localStorage);
    fill(sessionStorage, entry.sessionStorage);
  } catch (error) {
    // Storage blocked (e.g. a sandboxed frame): cookies may still be enough.
  }
}

// Creates a private browser context (like a separate incognito window)
// holding only one saved session's cookies, so a login never leaks into
// other scans running at the same time.
// Returns { context, session, close }; always call close() when done.
// A crawl opens ONE of these and scans every page in it, so cookies the
// website renews along the way are kept for the next pages.
async function openSessionContext(sessionName) {
  let session;
  try {
    session = loadSession(sessionName);
  } catch (error) {
    // Unknown or invalid session name: the user's mistake, so a 400.
    if (error instanceof SessionError) throw new UserInputError(error.message);
    throw error;
  }
  const context = await (await getBrowser()).createBrowserContext();
  try {
    if (session.cookies.length) await context.setCookie(...session.cookies);
  } catch (error) {
    await context.close().catch(() => {});
    throw error;
  }
  return { context, session, close: () => context.close().catch(() => {}) };
}

// Opens a new tab and returns { page, session, close }; always call close().
//   openTab()                 a normal logged-out tab
//   openTab('myapp')          a tab in its own new context with that session
//   openTab(null, shared)     a tab in an existing context from openSessionContext
async function openTab(sessionName, sharedSession) {
  if (!sessionName && !sharedSession) {
    const page = await (await getBrowser()).newPage();
    return { page, session: null, close: () => page.close().catch(() => {}) };
  }

  const owned = sharedSession ? null : await openSessionContext(sessionName);
  const { context, session } = sharedSession || owned;
  try {
    const page = await context.newPage();
    await page.evaluateOnNewDocument(restoreStorageInPage, session.storage);
    // A shared context stays open for the next page; an owned one closes with the tab.
    const close = owned ? owned.close : () => page.close().catch(() => {});
    return { page, session, close };
  } catch (error) {
    if (owned) await owned.close();
    throw error;
  }
}

// -------------------------------------------------------------------
// Opening an address
// -------------------------------------------------------------------

// True when the server answered "look at another address" (HTTP 3xx).
function isRedirect(answer) {
  return answer.status() >= 300 && answer.status() < 400;
}

// Opens an address and waits until the page has loaded, plus a little time
// for late scripts. Used by the scanner, flows, inspect.js and fix-report.js.
//
// Adverts and trackers sometimes never finish, so the "load" event never
// comes. If the page's own HTML is complete when the time is up, we carry on
// and return a note about it. If the HTML is not complete, this throws.
// Returns { response, note }; note is null when the page loaded normally.
async function openAddressInTab(page, url) {
  let response = null; // the answer for the page itself (after redirects)

  // Only the page itself counts, not images, scripts or frames inside it.
  const isMainPage = request => request.isNavigationRequest() && request.frame() === page.mainFrame();
  // A new address is being opened (also after a redirect): forget the old answer.
  const onRequest = request => { if (isMainPage(request)) response = null; };
  // A redirect (3xx) is not the page yet, so only a final answer is kept.
  const onResponse = answer => { if (isMainPage(answer.request()) && !isRedirect(answer)) response = answer; };

  page.on('request', onRequest);
  page.on('response', onResponse);
  let note = null;
  try {
    response = await page.goto(url, { waitUntil: 'load', timeout: PAGE_LOAD_TIMEOUT_MS });
  } catch (error) {
    // Anything but "HTML is there, extras are still loading" is a real failure.
    // Without an answer the tab may still show the previous page, so that fails too.
    if (!(error instanceof puppeteer.TimeoutError) || !response) throw error;
    const readyState = await page.evaluate(() => document.readyState).catch(() => 'loading');
    if (readyState === 'loading') throw error; // the HTML itself is not complete
    note = 'The page was still loading after ' + PAGE_LOAD_TIMEOUT_MS / 1000 + ' seconds (often adverts or trackers that never finish). ' +
      'It was checked as it was at that moment, so some late content may be missing.';
  } finally {
    page.off('request', onRequest);
    page.off('response', onResponse);
  }
  await new Promise(resolve => setTimeout(resolve, SETTLE_DELAY_MS));
  return { response, note };
}

// Reads every link on the page that a crawler may follow: plain links
// only (never buttons or forms), and not links that download a file.
// Runs inside the page.
function readLinksInPage() {
  return [...document.querySelectorAll('a[href], area[href]')]
    .filter(link => !link.hasAttribute('download'))
    .map(link => link.href);
}

// Same address, ignoring "?…" and "#…": used to spot a redirect to the login page.
function isSamePage(firstUrl, secondUrl) {
  const strip = url => { const parsed = new URL(url); return parsed.origin + parsed.pathname.replace(/\/+$/, ''); };
  try {
    return strip(firstUrl) === strip(secondUrl);
  } catch (error) {
    return false;
  }
}

// -------------------------------------------------------------------
// Result building
// -------------------------------------------------------------------

// Adds rule details to each raw finding from the page.
function enrichFindings(rawFindings) {
  return rawFindings.map((finding, index) => ({
    id: index + 1,                                   // simple number for the UI
    ...finding,
    rule: getRuleSummary(finding.ruleId)
  }));
}

// Counts findings by type and by WCAG level, for the summary cards.
function summariseFindings(findings) {
  const summary = { total: findings.length, errors: 0, warnings: 0, byLevel: { A: 0, AA: 0, AAA: 0 }, rulesAffected: 0 };
  const ruleIds = new Set();
  for (const finding of findings) {
    if (finding.type === 'error') summary.errors++;
    else summary.warnings++;
    if (summary.byLevel[finding.rule.level] !== undefined) summary.byLevel[finding.rule.level]++;
    ruleIds.add(finding.ruleId);
  }
  summary.rulesAffected = ruleIds.size;
  return summary;
}

// -------------------------------------------------------------------
// Checking a page that is already open (used by user flows)
// -------------------------------------------------------------------

// Runs all checks on the page as it is right now, without loading it
// again: e.g. with a menu or dialog open. The focus check runs last and
// focus is put back afterwards, so an open menu stays open as long as
// possible and the next flow step continues from the same place.
async function checkCurrentPage(page) {
  await page.evaluate(() => { window.__wcagCheckOptions = { focusCheckLast: true }; });
  const focusedBefore = await page.evaluateHandle(() => document.activeElement);
  try {
    return await page.evaluate(BROWSER_CHECKS_SOURCE);
  } finally {
    await focusedBefore.evaluate(element => element && element.focus && element.focus({ preventScroll: true })).catch(() => {});
    await focusedBefore.dispose().catch(() => {});
    await page.evaluate(() => { delete window.__wcagCheckOptions; }).catch(() => {});
  }
}

// -------------------------------------------------------------------
// The main scan
// -------------------------------------------------------------------

// Scans one page and returns the full report.
// options.session       = name of a saved session (from "npm run login"), to
//                         scan a page that needs a login. Leave out for public pages.
// options.sharedSession = a context from openSessionContext (used by the crawler).
// options.collectLinks  = true to add "links" (every link on the page) to the
//                         report, for the crawler. It removes them before saving.
async function scanPage(rawUrl, options = {}) {
  const url = normaliseUrl(rawUrl);           // throws on bad input
  const startedAt = Date.now();               // to measure how long it took
  const { page, session, close } = await openTab(options.session, options.sharedSession);
  const sessionNotes = [];

  try {
    // A session without cookies for this site cannot log us in here.
    if (session && !sessionCoversUrl(session, url)) {
      sessionNotes.push('Session "' + session.name + '" has no cookies or storage for ' + new URL(url).hostname +
        ', so this page was probably scanned logged out.');
    }

    await page.setViewport(VIEWPORT);

    // Some sites forbid injected scripts (Content Security Policy).
    // The checks must run, so we ask Chrome to ignore that policy.
    await page.setBypassCSP(true);

    // Open the page and wait for it. loadNote says if it never finished loading.
    let response;
    let loadNote;
    try {
      ({ response, note: loadNote } = await openAddressInTab(page, url));
    } catch (error) {
      // Typical causes: no internet, wrong address, site too slow.
      throw new UserInputError('Could not open the page: ' + error.message);
    }

    // An error page (404, 500…) would be scanned instead of the real page.
    const httpStatus = response ? response.status() : null;

    // Sent to the login page = the saved login has run out. Scanning the
    // login page instead would give a misleading report, so stop here.
    if (session && session.loginUrl && isSamePage(page.url(), session.loginUrl) && !isSamePage(url, session.loginUrl)) {
      throw new SessionExpiredError('Session "' + session.name + '" has expired: the page redirected to the login page (' +
        page.url() + '). Log in again with: npm run login -- ' + session.loginUrl + ' --name ' + session.name);
    }

    // Press Tab once so Chrome treats the session as "keyboard mode".
    // Then focus styles that use :focus-visible show up in check 7.
    await page.keyboard.press('Tab');

    // Run all 14 checks inside the page.
    const pageResult = await page.evaluate(BROWSER_CHECKS_SOURCE);
    const findings = enrichFindings(pageResult.findings);
    const links = options.collectLinks ? await page.evaluate(readLinksInPage) : undefined;

    return {
      requestedUrl: url,
      finalUrl: page.url(),                   // may differ after redirects
      httpStatus,
      pageTitle: await page.title(),
      scannedAt: new Date(startedAt).toISOString(),
      durationMs: Date.now() - startedAt,
      standard: 'WCAG 2.2',
      targetLevel: 'AA',
      // Which saved login was used (never its values), or null for a public scan.
      // inspect.js and fix-report.js read it to open the page logged in again.
      session: session ? { name: session.name, savedAt: session.savedAt } : null,
      summary: summariseFindings(findings),
      checksRun: pageResult.checksRun,
      notes: [...sessionNotes, ...(loadNote ? [loadNote] : []), ...pageResult.notes],
      findings,
      ...(links ? { links } : {})
    };
  } finally {
    // Always close the tab (and the session's private context), even if the scan failed.
    await close();
  }
}

// The rest is shared with inspect.js, fix-report.js and login.js, so they see pages the same way.
module.exports = {
  scanPage, closeBrowser, UserInputError, SessionExpiredError, getBrowser, openTab, openSessionContext,
  findBrowserExecutable, normaliseUrl, checkCurrentPage, enrichFindings, summariseFindings, isSamePage,
  openAddressInTab, VIEWPORT, BROWSER_CHECKS_SOURCE
};
