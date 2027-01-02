// =====================================================================
// inspect.js
// ---------------------------------------------------------------------
// Collects evidence about findings, so a person or an agent can decide
// whether each one is real or a false alarm. It decides nothing itself.
//
//   node src/inspect.js scan https://example.com   scan, save, list findings
//   node src/inspect.js scan <url> --session myapp  the same, logged in (see login.js)
//   node src/inspect.js show 102                   list findings of saved scan 102
//   node src/inspect.js look 102 1 5 9             examine findings 1, 5, 9 of scan 102
//   node src/inspect.js list                       list all saved scans
//
// Results and pictures are kept in the folder of that scan (see scan-store.js),
// so several pages can be checked at the same time.
// =====================================================================
const fs = require('fs');
const path = require('path');
const { scanPage, closeBrowser, openTab, openAddressInTab, VIEWPORT } = require('./scanner');
const { saveScan, loadScan, listScans } = require('./scan-store');
const { getState, openState, passesCheck } = require('./states');

// Most findings examined in one go, so one command stays quick.
const MAX_FINDINGS_PER_LOOK = 12;

// Space around the element in each picture, to show what is near it.
const PICTURE_PADDING_PX = 40;

// Biggest picture side, so a finding about a huge element stays readable.
const MAX_PICTURE_SIDE_PX = 1200;

// Wait after focusing, so fade-in focus styles have finished.
const FOCUS_SETTLE_MS = 500;

// Prints all saved scans, newest first, to look up a scan number.
function printScanList() {
  const scans = listScans();
  if (scans.length === 0) console.log('No saved scans yet.');
  for (const scan of scans) {
    console.log('Scan ' + scan.scanNumber + ' | ' + scan.siteName + ' / ' + scan.pageName + ' | ' + scan.errors +
      ' errors, ' + scan.warnings + ' warnings | ' + scan.scannedAt + ' | ' + scan.url);
  }
}

// Prints the findings of a saved scan in groups.
// Grouping matters: 25 copies of one problem usually share one answer.
function printFindings(scanNumber) {
  const { report, folder } = loadScan(scanNumber);
  console.log('SCAN NUMBER: ' + report.scanNumber + '\nFolder: ' + folder + '\nSite: ' + report.siteName + ' | Page: ' + report.pageName);

  // Numbers and quoted text are blanked, so similar messages group together.
  const groups = new Map();
  for (const finding of report.findings) {
    const pattern = finding.message.replace(/"[^"]*"/g, '"…"').replace(/\d+(\.\d+)?/g, 'N');
    const key = [finding.type, finding.ruleId, finding.stateStep, pattern].join('|');
    if (!groups.has(key)) groups.set(key, { example: finding, ids: [] });
    groups.get(key).ids.push(finding.id);
  }

  console.log(report.pageTitle + ' (' + report.finalUrl + ') HTTP ' + report.httpStatus);
  console.log(report.findings.length + ' findings in ' + groups.size + ' groups');
  for (const { example, ids } of groups.values()) {
    console.log('\n' + example.type.toUpperCase() + ' ' + example.ruleId + ' ' + example.rule.name);
    console.log('  ids: ' + ids.join(', '));
    const state = getState(report, example);
    if (state) console.log('  only after opening: ' + (state.label || 'see the message') + (example.check ? ' (keyboard check)' : ''));
    console.log('  example: ' + example.message);
  }
  for (const check of report.checksRun.filter(item => item.status === 'failed')) {
    console.log('CHECK FAILED: ' + check.label + ' - ' + check.error);
  }
  for (const note of report.notes) console.log('NOTE: ' + note);
  if (report.combinedFrom) {
    const { scanNumber: baseNumber, lastId, flowName } = report.combinedFrom;
    if (lastId > 0) console.log('NOTE: findings 1 to ' + lastId + ' are the same as in scan ' + baseNumber + ', with the same ids. If that scan has a review.md or ' +
      'fixes.json, they are still right for these ids: ' + loadScan(baseNumber).folder);
    console.log('NOTE: findings from id ' + (lastId + 1) + ' come from the flow "' + flowName + '": menus, popups and keyboard checks.');
  }
}

// Runs inside the page: reads the facts about one element.
function readElementFacts(element) {
  // Only the styles that matter for accessibility decisions.
  const styleNames = ['display', 'visibility', 'opacity', 'color', 'backgroundColor', 'backgroundImage',
    'fontSize', 'fontWeight', 'outline', 'boxShadow', 'clipPath', 'overflow', 'position'];
  const style = getComputedStyle(element);
  const box = element.getBoundingClientRect();

  // Opening tags of the closest parents, to show the context.
  const parents = [];
  for (let parent = element.parentElement; parent && parents.length < 5; parent = parent.parentElement) {
    parents.push(parent.cloneNode(false).outerHTML.replace(/<\/[^>]+>$/, '').slice(0, 250));
  }
  return {
    html: element.outerHTML.slice(0, 1200),
    visibleText: (element.innerText || '').slice(0, 200),
    parents,
    styles: Object.fromEntries(styleNames.map(name => [name, style[name]])),
    size: Math.round(box.width) + 'x' + Math.round(box.height) + 'px',
    labels: element.labels ? [...element.labels].map(label => label.innerText) : undefined
  };
}

// Runs inside the page: the element's position on the whole page.
// A short text in a full-width block would give a very wide, unreadable
// picture, so for wide elements only the part with content is used.
function readVisibleBox(element) {
  const WIDE_ELEMENT_PX = 500;
  let rect = element.getBoundingClientRect();
  if (rect.width > WIDE_ELEMENT_PX) {
    const range = document.createRange();
    range.selectNodeContents(element);
    const content = range.getBoundingClientRect();
    if (content.width > 0 && content.height > 0 && content.width < rect.width) {
      rect = { x: content.x, y: rect.y, width: content.width, height: rect.height };
    }
  }
  return { x: rect.x + window.scrollX, y: rect.y + window.scrollY, width: rect.width, height: rect.height };
}

// Works out the picture area: the element plus some space around it.
// Returns null when the element takes up no space.
async function getPictureArea(handle) {
  const box = await handle.evaluate(readVisibleBox);
  if (box.width === 0 || box.height === 0) return null;
  const x = Math.max(0, box.x - PICTURE_PADDING_PX);
  const y = Math.max(0, box.y - PICTURE_PADDING_PX);
  return {
    x, y,
    width: Math.min(MAX_PICTURE_SIDE_PX, box.x + box.width + PICTURE_PADDING_PX - x),
    height: Math.min(MAX_PICTURE_SIDE_PX, box.y + box.height + PICTURE_PADDING_PX - y)
  };
}

// Takes pictures without and with keyboard focus, and compares them.
// Two pictures are taken without focus: if those already differ, something
// is moving (video, carousel) and the comparison cannot be trusted.
// isOpenState = a menu or popup is open. Then nothing is scrolled or unfocused
// first, because that can close it.
async function comparePictures(page, handle, findingId, picturesFolder, isOpenState) {
  if (!isOpenState) {
    await handle.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.evaluate(() => document.activeElement && document.activeElement.blur());
  }
  await new Promise(resolve => setTimeout(resolve, FOCUS_SETTLE_MS));
  const clip = await getPictureArea(handle);
  if (!clip) return { picture: 'none: the element takes up no space' };

  const normalFile = path.join(picturesFolder, 'finding-' + findingId + '-normal.png');
  const focusedFile = path.join(picturesFolder, 'finding-' + findingId + '-focused.png');
  const normal = Buffer.from(await page.screenshot({ clip, path: normalFile }));
  await new Promise(resolve => setTimeout(resolve, FOCUS_SETTLE_MS));
  const normalAgain = Buffer.from(await page.screenshot({ clip }));

  // focusVisible asks Chrome to show the style keyboard users get.
  await handle.evaluate(element => element.focus({ preventScroll: true, focusVisible: true }));
  const gotFocus = await handle.evaluate(element => document.activeElement === element);
  if (!gotFocus) return { picture: normalFile, focus: 'this element cannot take keyboard focus' };
  await new Promise(resolve => setTimeout(resolve, FOCUS_SETTLE_MS));
  const focused = Buffer.from(await page.screenshot({ clip, path: focusedFile }));

  let focus = normal.equals(focused) ? 'NO pixel changed on focus' : 'pixels CHANGED on focus: compare both pictures';
  if (!normal.equals(normalAgain)) focus = 'unreliable: this area moves by itself. Compare both pictures';
  return { picture: normalFile, focusedPicture: focusedFile, focus };
}

// Does a failed keyboard check again and prints what happens: whether it still
// fails, and which element has the keyboard focus.
async function examineCheck(page, finding, picturesFolder) {
  const passed = await passesCheck(page, finding);
  const picture = path.join(picturesFolder, 'finding-' + finding.id + '-screen.png');
  await page.screenshot({ path: picture });
  const focused = await page.evaluate(() => document.activeElement && document.activeElement.outerHTML.slice(0, 300));
  const html = await page.$eval(finding.check.selector, element => element.outerHTML.slice(0, 1200)).catch(() => 'not on the page');
  console.log(JSON.stringify({ check: finding.check, resultNow: passed ? 'PASSES now' : 'STILL FAILS', elementWithFocus: focused, html, picture }, null, 1));
}

// Opens the scanned page again and prints the evidence for each finding.
async function runLook(scanNumber, ids) {
  const { report, folder } = loadScan(scanNumber);
  const picturesFolder = path.join(folder, 'pictures');
  fs.mkdirSync(picturesFolder, { recursive: true });
  console.log('Scan ' + report.scanNumber + ' | Page: ' + report.finalUrl + ' (scanned ' + report.scannedAt + ')');
  // Logged in again with the same saved session as the scan, if it used one.
  const { page, session } = await openTab(report.session && report.session.name);
  if (report.session) console.log('Using saved session "' + report.session.name + '"');
  await page.setViewport(VIEWPORT);
  // Opens the page with everything closed.
  const openPage = async () => {
    const { note } = await openAddressInTab(page, report.finalUrl);
    if (note) console.log('NOTE: ' + note);
    await page.keyboard.press('Tab'); // keyboard mode, the same as the scanner
  };
  let isPlainPage = false; // true while the page is open with everything closed

  for (const id of ids) {
    const finding = report.findings.find(item => item.id === id);
    console.log('\n===== Finding ' + id + ' =====');
    if (!finding) { console.log('No finding with this id.'); continue; }
    console.log(finding.type + ' ' + finding.ruleId + ': ' + finding.message);
    const state = getState(report, finding);
    if (!finding.selector) { console.log('This finding is about the whole page, not one element.'); continue; }
    try {
      if (state) {
        // Every finding gets a fresh page: looking at one can close the menu.
        console.log('Opening first: ' + (state.label || 'the steps of the flow'));
        isPlainPage = false;
        await openState(page, state, session);
        if (finding.check) { await examineCheck(page, finding, picturesFolder); continue; }
      } else if (!isPlainPage) {
        await openPage();
        isPlainPage = true;
      }
      const handle = await page.$(finding.selector);
      if (!handle) { console.log('NOT FOUND: the page changed since the scan. Selector: ' + finding.selector); continue; }
      const facts = await handle.evaluate(readElementFacts);
      // What a screen reader is told: role, name and state.
      const accessibility = await page.accessibility.snapshot({ root: handle, interestingOnly: false });
      const { role, name, description } = accessibility || {};
      const pictures = await comparePictures(page, handle, id, picturesFolder, Boolean(state));
      // The page may have changed, so show the scanned HTML for comparison.
      console.log(JSON.stringify({ scannedHtml: finding.snippet, ...facts, screenReader: { role, name, description }, ...pictures }, null, 1));
    } catch (error) {
      // For example the element was removed while we were looking at it.
      console.log('COULD NOT EXAMINE: ' + error.message);
    }
  }
}

// Reads the command line and starts the right job.
async function main() {
  const [command, ...values] = process.argv.slice(2);
  try {
    if (command === 'scan' && values[0]) {
      const sessionIndex = values.indexOf('--session');
      const session = sessionIndex >= 0 ? values[sessionIndex + 1] : undefined;
      printFindings(saveScan(await scanPage(values[0], { session })).scanNumber);
    } else if (command === 'show' && values[0]) {
      printFindings(values[0]);
    } else if (command === 'list') {
      printScanList();
    } else if (command === 'look' && values.length > 1) {
      const [scanNumber, ...ids] = values.map(Number); // the first number is the scan
      if (ids.length > MAX_FINDINGS_PER_LOOK) throw new Error('At most ' + MAX_FINDINGS_PER_LOOK + ' ids at a time.');
      await runLook(scanNumber, ids);
    } else {
      throw new Error('Usage: node src/inspect.js scan <url> [--session <name>] | show <scan> | look <scan> <id> [id…] | list');
    }
  } catch (error) {
    // Bad URL, page not reachable, or no browser found.
    console.error('Inspect failed: ' + error.message);
    process.exitCode = 1;
  } finally {
    await closeBrowser(); // otherwise Chrome keeps the process alive
  }
}

// Run only when started directly, not when fix-report.js borrows from this file.
if (require.main === module) main();

module.exports = { FOCUS_SETTLE_MS, getPictureArea, readVisibleBox };
