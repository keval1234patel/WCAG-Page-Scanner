// =====================================================================
// fix-report.js
// ---------------------------------------------------------------------
// Tries out suggested fixes and writes a report page with pictures.
//
// It opens the page of a saved scan in a hidden browser, applies each fix to
// that temporary copy, runs the checks again to see if the problem is gone,
// and takes a picture before and after. The real website is never changed.
//
//   node src/fix-report.js 102      tries the fixes for scan 102
//
// The fixes are read from fixes.json in the folder of that scan, and
// fix-report.html is written next to it. fixes.json is a JSON list. Each fix looks like this:
//   {
//     "id": 3,                          finding id from the scan
//     "sameAs": [4, 5],                 other findings with the same fix (optional)
//     "problem": "...", "why": "...",   plain-English explanation
//     "attributes": { "alt": "Logo" },  attributes to set, null removes one   }
//     "fixedHtml": "<button>…</button>",  replacement for the whole element    } one or more
//     "css": ".note { color: #333 }",     style rules to add                   }
//     "check": "..."                    what a person should confirm (optional)
//   }
// =====================================================================
const fs = require('fs');
const path = require('path');
const {
  closeBrowser, openTab, VIEWPORT, PAGE_LOAD_TIMEOUT_MS, SETTLE_DELAY_MS, BROWSER_CHECKS_SOURCE
} = require('./scanner');
const { FOCUS_SETTLE_MS, getPictureArea, readVisibleBox } = require('./inspect');
const { loadScan } = require('./scan-store');

// Most fixes tried in one report, so it stays quick and readable.
const MAX_FIXES = 12;

// Longest piece of HTML shown in the report.
const MAX_HTML_SHOWN = 700;

// The focus rule: its pictures must be taken while the element has focus.
const FOCUS_RULE_ID = '2.4.7';

// Frame colours in the pictures (red = problem, green = fixed).
const COLOUR_BEFORE = '#EA4335';
const COLOUR_AFTER = '#34A853';

// ---------------------------------------------------------------------
// Reading and checking the input
// ---------------------------------------------------------------------

// Reads the fixes and stops early with a clear message if one is unusable.
function readFixes(report, fixesFile) {
  if (!fs.existsSync(fixesFile)) throw new Error('No fixes found. Write them to ' + fixesFile + ' first.');
  const fixes = JSON.parse(fs.readFileSync(fixesFile, 'utf8'));
  if (!Array.isArray(fixes) || fixes.length === 0) throw new Error('Expected a JSON list with at least one fix.');
  if (fixes.length > MAX_FIXES) throw new Error('At most ' + MAX_FIXES + ' fixes at a time.');
  for (const fix of fixes) {
    if (!report.findings.some(finding => finding.id === fix.id)) throw new Error('No finding with id ' + fix.id + ' in scan ' + report.scanNumber + '.');
    if (!fix.attributes && !fix.fixedHtml && !fix.css) throw new Error('Fix ' + fix.id + ' needs attributes, fixedHtml or css.');
  }
  return fixes;
}

// ---------------------------------------------------------------------
// Trying a fix on the temporary copy of the page
// ---------------------------------------------------------------------

// Runs inside the page: applies the fix and returns the resulting element.
function applyFixInPage(element, fix) {
  if (fix.css) {
    const style = document.createElement('style');
    style.textContent = fix.css;
    document.head.appendChild(style);
  }
  let result = element;
  if (fix.fixedHtml) {
    const holder = document.createElement('template');
    holder.innerHTML = fix.fixedHtml.trim();
    const replacement = holder.content.firstElementChild;
    if (!replacement) throw new Error('fixedHtml contains no element');
    if (element) {
      element.replaceWith(holder.content);
    } else {
      document.head.appendChild(holder.content); // whole-page fix, e.g. a missing <title>
    }
    result = replacement;
  }
  for (const [name, value] of Object.entries(fix.attributes || {})) {
    if (!result) throw new Error('This finding has no element to set attributes on; use fixedHtml');
    if (value === null) result.removeAttribute(name);
    else result.setAttribute(name, value);
  }
  return result;
}

// Runs inside the page: keeps only the findings about this element or
// anything inside it.
function keepFindingsForElement(element, findings) {
  return findings.filter(finding => {
    const target = finding.selector && document.querySelector(finding.selector);
    return target && element.contains(target);
  });
}

// Runs all scanner checks and returns the findings about one element.
// Without an element (whole-page findings) it returns those without a selector.
async function checkElement(page, handle) {
  const { findings } = await page.evaluate(BROWSER_CHECKS_SOURCE);
  if (!handle) return findings.filter(finding => !finding.selector);
  return handle.evaluate(keepFindingsForElement, findings);
}

// Describes what a screen reader announces, e.g. 'image "Company logo"'.
async function getAnnouncement(page, handle) {
  const node = await page.accessibility.snapshot({ root: handle, interestingOnly: false });
  if (!node || node.role === 'none' || node.role === 'ignored') return 'nothing (skipped)';
  return node.role + (node.name ? ' "' + node.name + '"' : ', with no name');
}

// Takes a picture of the element with a coloured frame around it.
// Also returns a picture without the frame, used to spot visible changes.
async function takePicture(page, handle, frameColour, withFocus) {
  await handle.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  if (withFocus) await handle.evaluate(element => element.focus({ preventScroll: true, focusVisible: true }));
  await new Promise(resolve => setTimeout(resolve, FOCUS_SETTLE_MS));
  const clip = await getPictureArea(handle);
  if (!clip) return null; // the element takes up no space, so there is nothing to show

  const plain = Buffer.from(await page.screenshot({ clip }));
  const visibleBox = await handle.evaluate(readVisibleBox);
  const frame = await page.evaluateHandle((box, colour) => {
    const GAP_PX = 6; // keeps the frame off the element itself
    const div = document.createElement('div');
    div.style.cssText = 'position:absolute;pointer-events:none;box-sizing:border-box;z-index:2147483647;border:3px solid ' + colour +
      ';left:' + (box.x - GAP_PX) + 'px;top:' + (box.y - GAP_PX) + 'px;width:' + (box.width + 2 * GAP_PX) +
      'px;height:' + (box.height + 2 * GAP_PX) + 'px';
    document.documentElement.appendChild(div);
    return div;
  }, visibleBox, frameColour);
  const framed = Buffer.from(await page.screenshot({ clip }));
  await frame.evaluate(div => div.remove());
  return { plain, framed };
}

// Collects everything the report shows about the element at one moment.
async function recordState(page, handle, frameColour, withFocus) {
  const findings = await checkElement(page, handle);
  if (!handle) return { findings, html: '', announcement: null, picture: null };
  return {
    findings,
    html: await handle.evaluate(element => element.outerHTML),
    announcement: await getAnnouncement(page, handle),
    picture: await takePicture(page, handle, frameColour, withFocus)
  };
}

// Tries one fix and says whether it worked.
async function tryFix(page, handle, fix, finding) {
  if (finding.selector && !handle) return { status: 'NOT TESTED', detail: 'The page changed since the scan, so this element was not found.' };
  if (handle && !(await handle.evaluate(element => element.isConnected))) {
    return { status: 'NOT TESTED', detail: 'An earlier fix in this list replaced this element.' };
  }
  const withFocus = finding.ruleId === FOCUS_RULE_ID;
  const before = await recordState(page, handle, COLOUR_BEFORE, withFocus);

  const result = handle
    ? await handle.evaluateHandle(applyFixInPage, fix)
    : await page.evaluateHandle(fixToApply => window.applyFixInPage(null, fixToApply), fix);
  const after = await recordState(page, handle ? result.asElement() : null, COLOUR_AFTER, withFocus);

  // Worked = the same rule no longer complains here, and no other rule started to.
  const rulesBefore = new Set(before.findings.map(item => item.ruleId));
  const newProblems = after.findings.filter(item => !rulesBefore.has(item.ruleId));
  const countRule = state => state.findings.filter(item => item.ruleId === finding.ruleId).length;
  let status = 'WORKS';
  let detail = 'The scanner no longer reports this problem.';
  if (countRule(before) === 0) {
    status = 'NOT TESTED';
    detail = 'The scanner did not report this problem on the reopened page, so there was nothing to compare.';
  } else if (countRule(after) >= countRule(before)) {
    status = 'DOES NOT WORK';
    detail = 'Still reported: ' + after.findings.find(item => item.ruleId === finding.ruleId).message;
  } else if (newProblems.length > 0) {
    status = 'CAUSES A NEW PROBLEM';
    detail = newProblems.map(item => item.ruleId + ': ' + item.message).join(' ');
  }
  return { status, detail, before, after };
}

// ---------------------------------------------------------------------
// Writing the report page
// ---------------------------------------------------------------------

// Makes text safe to show, so HTML from the scanned page is not run.
function escapeHtml(text) {
  return String(text ?? '').replace(/[&<>"']/g, char => '&#' + char.charCodeAt(0) + ';');
}

// One picture with its caption; the image is stored inside the page itself.
function renderPicture(picture, label, title) {
  return '<figure class="col-md-6"><figcaption>' + label + '</figcaption><img class="img-fluid border" alt="' +
    escapeHtml(label + ' the fix: ' + title) + '" src="data:image/png;base64,' + picture.framed.toString('base64') + '"></figure>';
}

// The pictures of one fix. One is enough when the fix changes nothing visible.
function renderPictures({ before, after }, title) {
  if (!before || !before.picture) return '<p class="muted">No picture: this problem has nothing visible to show.</p>';
  if (!after.picture || before.picture.plain.equals(after.picture.plain)) {
    return '<div class="row">' + renderPicture(before.picture, 'Before', title) + '</div>' +
      '<p class="muted">It looks the same after the fix. The change is in what assistive technology gets.</p>';
  }
  return '<div class="row">' + renderPicture(before.picture, 'Before', title) + renderPicture(after.picture, 'After', title) + '</div>';
}

// A titled block of code.
function renderCode(title, code) {
  if (!code) return '';
  const shown = code.length > MAX_HTML_SHOWN ? code.slice(0, MAX_HTML_SHOWN) + ' …' : code;
  return '<h3>' + title + '</h3><pre tabindex="0"><code>' + escapeHtml(shown) + '</code></pre>';
}

// The full section for one fix.
function renderFix({ fix, finding, outcome }) {
  const title = finding.ruleId + ' ' + finding.rule.name;
  const { before, after } = outcome;
  const spoken = before && before.announcement && before.announcement !== after.announcement
    ? '<p><strong>Screen reader hears:</strong> ' + escapeHtml(before.announcement) + ' → ' + escapeHtml(after.announcement) + '</p>' : '';
  return '<section class="card p-4 mb-4"><h2>' + escapeHtml(title) + '</h2>' +
    '<p><span class="status ' + (outcome.status === 'WORKS' ? 'good' : 'bad') + '">' + outcome.status + '</span> ' + escapeHtml(outcome.detail) + '</p>' +
    '<p><strong>Problem:</strong> ' + escapeHtml(fix.problem) + '</p><p><strong>Why it matters:</strong> ' + escapeHtml(fix.why) + '</p>' +
    renderPictures(outcome, title) + spoken +
    renderCode('Current HTML', before ? before.html : finding.snippet) +
    renderCode('Corrected HTML', fix.attributes || fix.fixedHtml ? (after && after.html) || fix.fixedHtml : '') +
    renderCode('CSS to add', fix.css) +
    (fix.check ? '<p class="check"><strong>Please check:</strong> ' + escapeHtml(fix.check) + '</p>' : '') +
    (fix.sameAs && fix.sameAs.length ? '<p class="muted">Findings ' + escapeHtml(fix.sameAs.join(', ')) + ' need the same kind of fix. They were not tested one by one.</p>' : '') +
    '</section>';
}

// Builds the whole page from the sections.
function renderPage(report, results) {
  const worked = results.filter(result => result.outcome.status === 'WORKS').length;
  const pageName = report.pageTitle.trim() || 'a page without a title'; // some pages have no title
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Suggested fixes for ${escapeHtml(pageName)}</title>
<!-- Bootstrap CSS: grid, cards and spacing -->
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css">
<style>
  /* Project colours (Material palette) */
  :root { --color-primary: #1A73E8; --color-dark: #202124; --color-muted: #5F6368; --color-surface: #F8F9FA; --color-white: #FFFFFF; }
  body { background: var(--color-surface); color: var(--color-dark); font-family: Arial, sans-serif; }
  h1 { font-size: 1.8rem; } h2 { font-size: 1.3rem; } h3 { font-size: 1rem; margin-top: 1rem; }
  .card { background: var(--color-white); }
  .muted { color: var(--color-muted); }
  .status { color: var(--color-white); padding: 2px 10px; border-radius: 12px; font-weight: bold; }
  .good { background: #1E6E34; } .bad { background: #B3261E; } /* darker green and red, readable with white text */
  pre { background: var(--color-surface); padding: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
  .check { border-left: 4px solid #FBBC04; padding-left: 12px; }
</style>
</head>
<body>
<main class="container py-4">
<h1>Suggested fixes for ${escapeHtml(pageName)}</h1>
<p>Scan ${escapeHtml(report.scanNumber)} · ${escapeHtml(report.siteName)}<br>${escapeHtml(report.finalUrl)}</p>
<p><strong>${worked} of ${results.length} fixes tested and working.</strong> They were tried on a temporary copy; the website itself was not changed. A red frame marks the problem and a green frame marks the fixed version.</p>
${results.map(renderFix).join('\n')}
</main>
</body>
</html>`;
}

// ---------------------------------------------------------------------
// The main job
// ---------------------------------------------------------------------

// Tries every fix, writes the report and prints a short result list.
async function main() {
  try {
    const scanNumber = process.argv[2];
    if (!scanNumber) throw new Error('Usage: node src/fix-report.js <scan number>');
    const { report, folder } = loadScan(scanNumber);
    const fixes = readFixes(report, path.join(folder, 'fixes.json'));

    // Open the page the same way as the scanner does, logged in again
    // with the same saved session if the scan used one.
    const { page } = await openTab(report.session && report.session.name);
    await page.setViewport(VIEWPORT);
    await page.setBypassCSP(true);
    await page.goto(report.finalUrl, { waitUntil: 'load', timeout: PAGE_LOAD_TIMEOUT_MS });
    await new Promise(resolve => setTimeout(resolve, SETTLE_DELAY_MS));
    await page.keyboard.press('Tab');
    await page.evaluate('window.applyFixInPage = ' + applyFixInPage.toString());

    // Find every element first: a fix can change the position of others.
    const jobs = [];
    for (const fix of fixes) {
      const finding = report.findings.find(item => item.id === fix.id);
      jobs.push({ fix, finding, handle: finding.selector ? await page.$(finding.selector) : null });
    }

    const results = [];
    for (const { fix, finding, handle } of jobs) {
      let outcome;
      try {
        outcome = await tryFix(page, handle, fix, finding);
      } catch (error) {
        // For example fixedHtml that is not valid HTML. The other fixes continue.
        outcome = { status: 'NOT TESTED', detail: error.message };
      }
      results.push({ fix, finding, outcome });
      console.log('Finding ' + fix.id + ' (' + finding.ruleId + '): ' + outcome.status + '. ' + outcome.detail);
    }

    // One report per scan: trying improved fixes replaces the earlier report.
    const reportPath = path.join(folder, 'fix-report.html');
    fs.writeFileSync(reportPath, renderPage(report, results));
    console.log('\nPage: ' + report.finalUrl + '\nReport: ' + reportPath);
  } catch (error) {
    console.error('Fix report failed: ' + error.message);
    process.exitCode = 1;
  } finally {
    await closeBrowser(); // otherwise Chrome keeps the process alive
  }
}

main();
