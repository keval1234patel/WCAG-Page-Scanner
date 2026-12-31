// =====================================================================
// login.js
// ---------------------------------------------------------------------
// Saves a login so the scanner can check pages that need one.
//
//   npm run login -- https://myapp.com/login              name from the site
//   npm run login -- https://myapp.com/login --name myapp  choose the name
//   npm run login -- --list                                 list saved sessions
//
// How it works:
//   1. A normal (visible) Chrome window opens on the login page.
//      It is a fresh, empty browser: not your everyday Chrome profile.
//   2. You log in by hand: password, MFA code, SSO, anything.
//   3. You press Enter in this terminal.
//   4. The cookies, localStorage and sessionStorage are saved to
//      sessions/<name>.json. Your password is never saved.
// Then scan with:  npm run scan -- <page URL> --session <name>
// =====================================================================
const readline = require('readline');
const puppeteer = require('puppeteer-core');
const { findBrowserExecutable, normaliseUrl } = require('./scanner');
const { saveSession, listSessions, checkSessionName, suggestSessionName, getSessionDomains } = require('./session-store');

// Size of the login window, a common laptop screen.
const LOGIN_WINDOW_SIZE = '1280,900';

// Longest time we wait for the login page to open = 60 seconds
// (login pages often redirect to an SSO provider first).
const LOGIN_PAGE_TIMEOUT_MS = 60000;

// -------------------------------------------------------------------
// Reading what the website stored
// -------------------------------------------------------------------

// Turns cookies read from the browser into cookies that can be put back.
// Fields that only describe a cookie (size, session) are dropped.
function toSavableCookie(cookie) {
  const { size, session, partitionKeyOpaque, ...savable } = cookie;
  if (session) delete savable.expires; // keep it a session cookie
  return savable;
}

// Reads localStorage and sessionStorage of one open tab.
// Runs inside the page, so it can only see that tab's own website.
function readStorageInPage() {
  const copy = store => {
    const values = {};
    for (let index = 0; index < store.length; index++) {
      const key = store.key(index);
      values[key] = store.getItem(key);
    }
    return values;
  };
  return { origin: location.origin, localStorage: copy(localStorage), sessionStorage: copy(sessionStorage) };
}

// Collects everything the websites stored in this browser.
// Exported so tests can use it without a person pressing Enter.
async function captureSession(browser) {
  // All cookies of the browser, for every website (incl. SSO providers).
  const cookies = (await browser.cookies())
    .filter(cookie => !cookie.partitionKeyOpaque) // cannot be put back
    .map(toSavableCookie);

  // Storage can only be read from open tabs, one website per tab.
  const storageByOrigin = new Map();
  for (const page of await browser.pages()) {
    if (!/^https?:/.test(page.url())) continue; // skip empty tabs (about:blank)
    try {
      const entry = await page.evaluate(readStorageInPage);
      const hasValues = Object.keys(entry.localStorage).length + Object.keys(entry.sessionStorage).length > 0;
      if (hasValues) storageByOrigin.set(entry.origin, entry);
    } catch (error) {
      // The tab was navigating or blocks storage: its cookies are still saved.
      console.log('Note: could not read storage of ' + page.url() + ' (' + error.message + ')');
    }
  }
  return { cookies, storage: [...storageByOrigin.values()] };
}

// -------------------------------------------------------------------
// Talking to the person in the terminal
// -------------------------------------------------------------------

// Waits until the person presses Enter. Rejects if the login window is
// closed first, because then nothing can be read from it any more.
function waitForEnter(browser) {
  return new Promise((resolve, reject) => {
    const terminal = readline.createInterface({ input: process.stdin, output: process.stdout });
    const onWindowClosed = () => {
      terminal.close();
      reject(new Error('The login window was closed before the session was saved. Run the command again, and press Enter here BEFORE closing the window.'));
    };
    browser.once('disconnected', onWindowClosed);
    terminal.question('\nWhen you are logged in and see your application, press Enter here to save the session... ', () => {
      browser.off('disconnected', onWindowClosed);
      terminal.close();
      resolve();
    });
  });
}

// Prints all saved sessions (never their values).
function printSessionList() {
  const sessions = listSessions();
  if (sessions.length === 0) console.log('No saved sessions yet. Create one with: npm run login -- <login page URL>');
  for (const session of sessions) {
    console.log(session.name + ' | ' + session.domains.join(', ') + ' | ' + session.cookieCount + ' cookies | saved ' +
      session.savedAt + (session.firstCookieExpiresAt ? ' | first cookie ends ' + session.firstCookieExpiresAt : ''));
  }
}

// Reads "--name myapp" style values from the command line.
function readOption(args, option) {
  const index = args.indexOf(option);
  return index >= 0 ? args[index + 1] : undefined;
}

// -------------------------------------------------------------------
// The main job
// -------------------------------------------------------------------

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--list')) {
    printSessionList();
    return;
  }

  // The URL is the first value that is not an option or an option's value.
  const nameOption = readOption(args, '--name');
  const rawUrl = args.find((arg, index) => !arg.startsWith('--') && args[index - 1] !== '--name');
  if (!rawUrl) {
    console.log('Usage: npm run login -- <login page URL> [--name <session name>]\n       npm run login -- --list');
    process.exitCode = 1;
    return;
  }

  let browser = null;
  try {
    const loginUrl = normaliseUrl(rawUrl);
    const name = checkSessionName(nameOption || suggestSessionName(loginUrl));

    // A fresh, visible browser with an empty temporary profile.
    browser = await puppeteer.launch({
      executablePath: findBrowserExecutable(),
      headless: false,
      defaultViewport: null, // the page uses the real window size
      args: ['--no-first-run', '--no-default-browser-check', '--window-size=' + LOGIN_WINDOW_SIZE]
    });
    const [page] = await browser.pages();
    console.log('Opening ' + loginUrl + ' in a new browser window. Log in there.');
    await page.goto(loginUrl, { waitUntil: 'domcontentloaded', timeout: LOGIN_PAGE_TIMEOUT_MS })
      .catch(error => console.log('Note: the page is slow to open (' + error.message + '). You can still log in.'));

    await waitForEnter(browser);
    const session = await captureSession(browser);
    if (session.cookies.length === 0 && session.storage.length === 0) {
      throw new Error('Nothing was saved: the website stored no cookies or storage. Did the login finish?');
    }

    // Still on the login page usually means the login did not finish.
    const currentUrl = (await browser.pages()).map(tab => tab.url()).find(url => /^https?:/.test(url)) || '';
    const file = saveSession(name, { loginUrl, cookies: session.cookies, storage: session.storage });

    console.log('\nSaved session "' + name + '": ' + session.cookies.length + ' cookies for ' +
      getSessionDomains(session).join(', ') + ', storage for ' + session.storage.length + ' website(s).');
    console.log('File: ' + file);
    if (currentUrl.split(/[?#]/)[0] === loginUrl.split(/[?#]/)[0]) {
      console.log('WARNING: the window was still on the login page. If the login did not finish, run this command again.');
    }
    console.log('\nScan a logged-in page with:\n  npm run scan -- <page URL> --session ' + name);
    console.log('Keep this file private: anyone who has it is logged in as you until the session ends.');
  } catch (error) {
    console.error('Login failed: ' + error.message);
    process.exitCode = 1;
  } finally {
    if (browser && browser.connected) await browser.close().catch(() => {});
  }
}

// Run only when started directly, not when a test borrows captureSession.
if (require.main === module) main();

module.exports = { captureSession };
