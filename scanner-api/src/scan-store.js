// =====================================================================
// scan-store.js
// ---------------------------------------------------------------------
// Saves every scan with its own number, in a folder per application and
// per page, so results never get mixed up:
//
//   scan-results/
//     www.bbc.com/          the application (site name)
//       home/               the page
//         scan-102/         one scan
//           scan.json       the full scan result
//           pictures/       pictures of the findings (from inspect.js)
//           review.md       verdicts of the false-alarm-checker agent
//           fixes.json      fixes suggested by the fix-advisor agent
//           fix-report.html the report with before and after pictures
//     _index/102.json       says which folder belongs to scan 102
// =====================================================================
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// The main folder for all results (can be changed for testing).
const RESULTS_FOLDER = process.env.SCAN_RESULTS_FOLDER || path.join(__dirname, '..', '..', 'scan-results');

// One small file per scan number. Scan numbers are unique across all sites.
const INDEX_FOLDER = path.join(RESULTS_FOLDER, '_index');

// Longest folder name for a page, because Windows limits path lengths.
const MAX_PAGE_NAME_LENGTH = 60;

// Length of the code that tells apart pages which differ only after "?".
const QUERY_CODE_LENGTH = 6;

// Names Windows does not allow for folders.
const RESERVED_WINDOWS_NAMES = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

// Turns any text into a safe folder name: letters, digits, dots and dashes.
function toFolderName(text) {
  const name = text.replace(/[^a-z0-9.]+|\.{2,}/gi, '-').replace(/^[-.]+|[-.]+$/g, '').toLowerCase();
  return RESERVED_WINDOWS_NAMES.test(name.split('.')[0]) ? 'page-' + name : name;
}

// A short code made from a text: the same text always gives the same code.
function makeShortCode(text) {
  return crypto.createHash('sha256').update(text).digest('hex').slice(0, QUERY_CODE_LENGTH);
}

// The application a URL belongs to, e.g. "www.bbc.com" or "localhost-4200".
function getSiteName(url) {
  return toFolderName(new URL(url).host) || 'unknown-site';
}

// The page within the application, e.g. "home" or "products-shoes".
function getPageName(url) {
  const { pathname, search, hash } = new URL(url);
  // Some apps put the page after "#/" (e.g. /#/contact), so that part counts too.
  const route = hash.startsWith('#/') || hash.startsWith('#!') ? hash : '';
  const fullName = toFolderName(pathname + route) || 'home';
  // A cut-off name or a "?…" part gets a code, so different pages stay apart.
  const needsCode = search || fullName.length > MAX_PAGE_NAME_LENGTH;
  const shortName = fullName.slice(0, MAX_PAGE_NAME_LENGTH).replace(/[-.]+$/, '');
  return needsCode ? shortName + '-' + makeShortCode(pathname + search + route) : shortName;
}

// Reserves the next free scan number by creating its index file.
// The 'wx' flag fails if the file exists, so two scans that finish at the
// same moment can never get the same number.
function claimScanNumber() {
  fs.mkdirSync(INDEX_FOLDER, { recursive: true });
  const usedNumbers = fs.readdirSync(INDEX_FOLDER).map(name => parseInt(name, 10)).filter(Number.isInteger);
  let number = Math.max(0, ...usedNumbers) + 1;
  for (;;) {
    try {
      fs.writeFileSync(path.join(INDEX_FOLDER, number + '.json'), '{}', { flag: 'wx' });
      return number;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error; // e.g. disk full or no permission
      number++; // someone else just took this number: try the next one
    }
  }
}

// Saves a scan and returns the report with its number and names added.
function saveScan(report) {
  const scanNumber = claimScanNumber();
  const siteName = getSiteName(report.finalUrl);
  const pageName = getPageName(report.finalUrl);
  const savedReport = { scanNumber, siteName, pageName, ...report };

  // Stored with "/" and relative, so the main folder can be moved.
  const folder = [siteName, pageName, 'scan-' + scanNumber].join('/');
  const fullFolder = path.join(RESULTS_FOLDER, folder);
  fs.mkdirSync(fullFolder, { recursive: true });
  fs.writeFileSync(path.join(fullFolder, 'scan.json'), JSON.stringify(savedReport, null, 2));

  const { summary, finalUrl, scannedAt } = report;
  fs.writeFileSync(path.join(INDEX_FOLDER, scanNumber + '.json'), JSON.stringify({
    scanNumber, siteName, pageName, url: finalUrl, scannedAt, errors: summary.errors, warnings: summary.warnings, folder
  }, null, 2));
  return savedReport;
}

// Finds a saved scan by its number. Returns the report and its folder.
function loadScan(scanNumber) {
  const indexFile = path.join(INDEX_FOLDER, Number(scanNumber) + '.json');
  const entry = fs.existsSync(indexFile) ? JSON.parse(fs.readFileSync(indexFile, 'utf8')) : {};
  if (!entry.folder) throw new Error('There is no saved scan with number ' + scanNumber + '.');
  const folder = path.join(RESULTS_FOLDER, entry.folder);
  const scanFile = path.join(folder, 'scan.json');
  if (!fs.existsSync(scanFile)) throw new Error('The results of scan ' + scanNumber + ' were deleted or moved.');
  return { report: JSON.parse(fs.readFileSync(scanFile, 'utf8')), folder };
}

// Lists all saved scans, newest first.
function listScans() {
  if (!fs.existsSync(INDEX_FOLDER)) return [];
  return fs.readdirSync(INDEX_FOLDER)
    .map(name => JSON.parse(fs.readFileSync(path.join(INDEX_FOLDER, name), 'utf8')))
    .filter(entry => entry.folder) // skip a scan that is being saved right now
    .sort((first, second) => second.scanNumber - first.scanNumber);
}

module.exports = { RESULTS_FOLDER, saveScan, loadScan, listScans, getSiteName, getPageName };
