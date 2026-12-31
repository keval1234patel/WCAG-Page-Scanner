// =====================================================================
// session-store.js
// ---------------------------------------------------------------------
// Saves and loads "sessions": what a website stores in the browser after
// someone logs in (cookies, localStorage and sessionStorage). A scan that
// loads a session sees the pages a logged-in user sees.
//
//   scanner-api/sessions/
//     myapp.json      one saved login, made by "npm run login"
//
// A session file works like a key to the account: anyone who has it is
// logged in until the website ends the session. So the folder is kept
// out of git, and the API never sends cookie values to the browser UI.
// The password itself is never saved: the person types it in the
// login window, and only what the website stores afterwards is kept.
// =====================================================================
const fs = require('fs');
const path = require('path');

// Where session files are kept (can be changed, e.g. for testing).
const SESSIONS_FOLDER = process.env.SCAN_SESSIONS_FOLDER || path.join(__dirname, '..', 'sessions');

// Allowed session names: letters, digits and dashes, 1 to 40 characters.
// This also stops names like "../secret" from reaching other folders.
const SESSION_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/i;

// Version of the file layout, so a future change can still read old files.
const SESSION_FILE_VERSION = 1;

// A special error type for unusable session names or missing sessions,
// so the API can answer with "400 Bad Request".
class SessionError extends Error {}

// Throws a friendly error if the name cannot be used as a session name.
function checkSessionName(name) {
  if (!SESSION_NAME_PATTERN.test(String(name || ''))) {
    throw new SessionError('"' + name + '" is not a valid session name. Use letters, digits and dashes (at most 40).');
  }
  return String(name).toLowerCase();
}

// Turns a site name like "www.my-app.com" into a session name "www-my-app-com".
function suggestSessionName(url) {
  const name = new URL(url).host.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return name.slice(0, 40).replace(/-+$/, '') || 'session';
}

// The file of one session.
function getSessionFile(name) {
  return path.join(SESSIONS_FOLDER, checkSessionName(name) + '.json');
}

// Saves a session and returns the path of its file.
// session = { loginUrl, cookies: [...], storage: [{ origin, localStorage, sessionStorage }] }
function saveSession(name, session) {
  const file = getSessionFile(name);
  fs.mkdirSync(SESSIONS_FOLDER, { recursive: true });
  const content = { version: SESSION_FILE_VERSION, name: checkSessionName(name), savedAt: new Date().toISOString(), ...session };
  // mode 0o600 = only the owner may read it (has effect on Mac/Linux).
  fs.writeFileSync(file, JSON.stringify(content, null, 2), { mode: 0o600 });
  return file;
}

// Loads a saved session by name. Throws a friendly error if it is missing.
function loadSession(name) {
  const file = getSessionFile(name);
  if (!fs.existsSync(file)) {
    throw new SessionError('There is no saved session called "' + name + '". Create it with: npm run login -- <login page URL> --name ' + name);
  }
  const session = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(session.cookies) || !Array.isArray(session.storage)) {
    throw new SessionError('The session file "' + file + '" is damaged. Create it again with npm run login.');
  }
  return session;
}

// The websites (cookie domains) a session holds cookies for, e.g. ["myapp.com"].
function getSessionDomains(session) {
  return [...new Set(session.cookies.map(cookie => cookie.domain.replace(/^\./, '')))].sort();
}

// True if the session has at least one cookie that the browser would send to this URL's host.
function sessionCoversUrl(session, url) {
  const host = new URL(url).hostname;
  return session.cookies.some(cookie => {
    const domain = cookie.domain.replace(/^\./, '');
    return host === domain || host.endsWith('.' + domain);
  }) || session.storage.some(entry => new URL(entry.origin).hostname === host);
}

// The time the first cookie with an end date runs out, or null if no
// cookie has one. A website can still end a session earlier on its server.
function getEarliestCookieExpiry(session) {
  const ends = session.cookies.map(cookie => cookie.expires).filter(seconds => typeof seconds === 'number' && seconds > 0);
  return ends.length ? new Date(Math.min(...ends) * 1000).toISOString() : null;
}

// Lists saved sessions WITHOUT any secret values, for the UI and the terminal.
function listSessions() {
  if (!fs.existsSync(SESSIONS_FOLDER)) return [];
  return fs.readdirSync(SESSIONS_FOLDER)
    .filter(fileName => fileName.endsWith('.json') && SESSION_NAME_PATTERN.test(fileName.slice(0, -5)))
    .map(fileName => {
      try {
        const session = loadSession(fileName.slice(0, -5));
        return {
          name: session.name,
          loginUrl: session.loginUrl,
          savedAt: session.savedAt,
          domains: getSessionDomains(session),
          cookieCount: session.cookies.length,
          firstCookieExpiresAt: getEarliestCookieExpiry(session)
        };
      } catch (error) {
        return null; // a damaged file is skipped instead of breaking the list
      }
    })
    .filter(Boolean)
    .sort((first, second) => first.name.localeCompare(second.name));
}

module.exports = {
  SESSIONS_FOLDER, SessionError, checkSessionName, suggestSessionName, saveSession, loadSession,
  listSessions, getSessionDomains, sessionCoversUrl, getEarliestCookieExpiry
};
