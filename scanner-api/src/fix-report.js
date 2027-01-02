// =====================================================================
// fix-report.js
// ---------------------------------------------------------------------
// Tries out suggested fixes and writes the client report with pictures
// (its layout, levels and counts are in report-page.js).
//
// It opens the page of a saved scan in a hidden browser, applies each fix to
// that temporary copy, runs the checks again to see if the problem is gone,
// and takes a picture before and after. The real website is never changed.
//
//   node src/fix-report.js 102      tries the fixes for scan 102
//
// The fixes are read from fixes.json in the folder of that scan, and
// fix-report.html is written next to it, with the same report as fix-report.pdf.
// manager-report.pdf has only its first page, for managers.
// Problems inside a menu or popup (see states.js) are tested on a fresh page,
// after repeating the steps that open it.
// Without problems it writes no-problems-report.pdf instead: when the scan found
// nothing, or when a review found only false alarms and fixes.json is an empty list.
// fixes.json is a JSON list. Each fix looks like this:
//   {
//     "id": 3,                          finding id from the scan
//     "sameAs": [4, 5],                 other findings with the same fix (optional)
//     "problem": "...", "why": "...",   plain-English explanation
//     "attributes": { "alt": "Logo" },  attributes to set, null removes one   }
//     "fixedHtml": "<button>…</button>",  replacement for the whole element    } one or more
//     "css": ".note { color: #333 }",     style rules to add                   }
//     "script": "document.…",             JavaScript to add, for keyboard problems
//                                       that HTML and CSS cannot solve         }
//     "check": "..."                    what a person should confirm (optional)
//     "impact": "...",                  the effect in one short line, for the cards of the manager report (optional)
//     "effort": "small",                small, moderate or large (optional)
//     "who": ["developer"],             developer, designer and/or content (optional)
//     "measured": { "3": [2.5, 4.5] }   contrast measured by hand, and the value needed, per finding id:
//                                       only for text the scanner could not measure (optional)
//   }
// =====================================================================
const fs = require('fs');
const path = require('path');
const {
  closeBrowser, openTab, openAddressInTab, checkCurrentPage, VIEWPORT, BROWSER_CHECKS_SOURCE
} = require('./scanner');
const { FOCUS_SETTLE_MS, getPictureArea, readVisibleBox } = require('./inspect');
const { loadScan } = require('./scan-store');
const { getState, openState, passesCheck } = require('./states');
const { printHtmlToPdf } = require('./pdf-report');
const { renderReportPage, renderNoProblemsPage, EFFORTS, PEOPLE } = require('./report-page');

// Most fixes tried in one report, so it stays quick and readable.
const MAX_FIXES = 20;

// A page with fewer words is probably not the real page, but for example an
// error or an "are you a robot?" page. It must not get a "No problems" report.
const MIN_PAGE_WORDS = 30;

// The first HTTP status that means an error, e.g. 404 (not found).
const FIRST_ERROR_STATUS = 400;

// The focus rule: its pictures must be taken while the element has focus.
const FOCUS_RULE_ID = '2.4.7';

// Whole-page pictures are cut into strips of this height, so each strip
// fits on one A4 page of the PDF and stays readable.
const PAGE_STRIP_HEIGHT_PX = 3200;

// Longest part of a page that is pictured, so endless pages stop somewhere.
const MAX_PAGE_PICTURE_HEIGHT_PX = 24000;

// JPEG quality of the whole-page pictures: readable, but a small file.
const PAGE_PICTURE_QUALITY = 70;

// Pause at each screen while scrolling, so pictures that load late can appear.
const SCROLL_PAUSE_MS = 150;

// Smallest close-up picture, so a tiny element is shown with its surroundings.
const MIN_PICTURE_WIDTH_PX = 320;
const MIN_PICTURE_HEIGHT_PX = 120;

// Smallest picture of a keyboard check: the popup and some of the page around it.
const MIN_CHECK_PICTURE_WIDTH_PX = 640;
const MIN_CHECK_PICTURE_HEIGHT_PX = 360;

// Most times one strip of the page is pictured while waiting for it to be complete.
const MAX_PICTURE_TRIES = 4;

// Time for a slide that is moving to reach its place.
const SLIDE_SETTLE_MS = 1500;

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
    if (!fix.attributes && !fix.fixedHtml && !fix.css && !fix.script) throw new Error('Fix ' + fix.id + ' needs attributes, fixedHtml, css or script.');
    // A typing mistake here would leave a hole on the manager page.
    if (fix.effort && !Object.hasOwn(EFFORTS, fix.effort)) throw new Error('Fix ' + fix.id + ': effort must be one of ' + Object.keys(EFFORTS).join(', ') + '.');
    if (fix.who && !(Array.isArray(fix.who) && fix.who.every(key => Object.hasOwn(PEOPLE, key)))) throw new Error('Fix ' + fix.id + ': who must be a list with ' + Object.keys(PEOPLE).join(', ') + '.');
  }
  // The report counts every id, so each one must exist and be listed once.
  const usedIds = new Set();
  for (const id of fixes.flatMap(fix => [fix.id, ...(fix.sameAs || [])])) {
    if (!report.findings.some(finding => finding.id === id)) throw new Error('No finding with id ' + id + ' in scan ' + report.scanNumber + '.');
    if (usedIds.has(id)) throw new Error('Finding ' + id + ' is listed more than once in fixes.json.');
    usedIds.add(id);
  }
  return fixes;
}

// How many findings a person still has to check, from the totals in review.md,
// e.g. "50 findings: 2 real, 48 false alarms, 0 need a human". The last total
// counts, because a later check can be added below the first one. Returns null
// without a review: the report then counts everything the scanner was unsure of.
function readUndecidedCount(folder) {
  const reviewFile = path.join(folder, 'review.md');
  if (!fs.existsSync(reviewFile)) return null;
  const totals = [...fs.readFileSync(reviewFile, 'utf8').matchAll(/(\d+) needs? a human/gi)];
  return totals.length > 0 ? Number(totals[totals.length - 1][1]) : null;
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

// Runs the JavaScript of a fix, if it has any. A mistake in it gives an error here.
async function runFixScript(page, fix) {
  if (fix.script) await page.evaluate('(() => {\n' + fix.script + '\n})()');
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

// Draws a coloured frame on top of the page and returns it, to remove it later.
async function addFrame(page, box, colour) {
  return page.evaluateHandle((frameBox, frameColour) => {
    const GAP_PX = 6; // keeps the frame off the element itself
    const div = document.createElement('div');
    div.style.cssText = 'position:absolute;pointer-events:none;box-sizing:border-box;z-index:2147483647;border:3px solid ' + frameColour +
      ';left:' + (frameBox.x - GAP_PX) + 'px;top:' + (frameBox.y - GAP_PX) + 'px;width:' + (frameBox.width + 2 * GAP_PX) +
      'px;height:' + (frameBox.height + 2 * GAP_PX) + 'px';
    document.documentElement.appendChild(div);
    return div;
  }, box, colour);
}

// Makes a small picture area larger on all sides, without leaving the page.
function widenPictureArea(area, minWidth = MIN_PICTURE_WIDTH_PX, minHeight = MIN_PICTURE_HEIGHT_PX) {
  const width = Math.max(area.width, minWidth);
  const height = Math.max(area.height, minHeight);
  const x = area.x - (width - area.width) / 2;
  const y = area.y - (height - area.height) / 2;
  return { x: Math.max(0, Math.min(x, VIEWPORT.width - width)), y: Math.max(0, y), width, height };
}

// Remembers which parts of the menus are shown before anything was tested, so
// hideOverlays can recognise a menu that our own focus check opened.
async function rememberOpenMenus(page) {
  await page.evaluate(() => {
    window.menuPartsShownAtStart = new Set(Array.from(document.querySelectorAll('nav *, header *, [role="menu"]'))
      .filter(element => element.checkVisibility({ opacityProperty: true, visibilityProperty: true })));
  });
}

// Remembers what floats over the page before a menu or popup is opened, such as
// a cookie box, so hideOverlays does not hide the popup itself.
async function rememberStartOverlays(page) {
  await page.evaluate(() => {
    window.overlaysShownAtStart = new Set(Array.from(document.querySelectorAll('body *'))
      .filter(element => getComputedStyle(element).position === 'fixed' && element.checkVisibility({ opacityProperty: true, visibilityProperty: true })));
  });
}

// Makes everything see-through that lies on top of the page and is not part of
// it: cookie boxes, chat buttons, and menus opened by our focus check. A bar at
// the very top stays, because that is the normal header of many sites. Nothing
// is hidden that contains one of the given elements, or lies inside one.
// Returns what was changed, for showOverlays.
async function hideOverlays(page, handles) {
  return page.evaluateHandle((...targets) => {
    const MAX_TOP_BAR_SHARE = 1 / 3; // a taller element at the top is a pop-up, not a header
    const canSee = element => element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const isTarget = element => targets.some(target => element.contains(target) || target.contains(element));
    const startParts = window.menuPartsShownAtStart;
    const overlays = Array.from(document.querySelectorAll('body *')).filter(element => {
      const { position } = getComputedStyle(element);
      if ((position !== 'fixed' && position !== 'absolute') || !canSee(element) || isTarget(element)) return false;
      if (position === 'fixed') {
        // With a popup open, only what was already there before is in the way.
        if (window.overlaysShownAtStart && !window.overlaysShownAtStart.has(element)) return false;
        const box = element.getBoundingClientRect();
        return box.top > 0 || box.height > window.innerHeight * MAX_TOP_BAR_SHARE;
      }
      return Boolean(startParts) && !startParts.has(element) && element.matches('nav *, header *, [role="menu"]');
    });
    // See-through instead of removed, so nothing on the page moves.
    const changes = [];
    for (const element of overlays) {
      for (const [name, value] of [['transition', 'none'], ['opacity', '0']]) {
        changes.push({ element, name, value: element.style.getPropertyValue(name), priority: element.style.getPropertyPriority(name) });
        element.style.setProperty(name, value, 'important');
      }
    }
    return changes;
  }, ...handles);
}

// Shows everything again that hideOverlays made see-through.
async function showOverlays(changes) {
  await changes.evaluate(list => {
    for (const { element, name, value, priority } of list) {
      if (value) element.style.setProperty(name, value, priority);
      else element.style.removeProperty(name);
    }
  });
}

// Takes a picture of the element with a coloured frame around it.
// Also returns a picture without the frame, used to spot visible changes.
async function takePicture(page, handle, frameColour, withFocus) {
  await handle.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await restoreSliders(page);
  if (withFocus) await handle.evaluate(element => element.focus({ preventScroll: true, focusVisible: true }));
  await new Promise(resolve => setTimeout(resolve, FOCUS_SETTLE_MS));
  const area = await getPictureArea(handle);
  if (!area) return null; // the element takes up no space, so there is nothing to show
  const clip = widenPictureArea(area);

  const hidden = await hideOverlays(page, [handle]);
  try {
    const plain = Buffer.from(await page.screenshot({ clip }));
    const frame = await addFrame(page, await handle.evaluate(readVisibleBox), frameColour);
    const framed = Buffer.from(await page.screenshot({ clip }));
    await frame.evaluate(div => div.remove());
    return { plain, framed };
  } finally {
    await showOverlays(hidden); // the checks must see the page as it really is
  }
}

// Scrolls down the whole page once, because many sites only load a picture
// when it comes into view. Then goes back to the top.
async function loadLatePictures(page) {
  await page.evaluate(async (maxHeight, pause) => {
    for (let y = 0; y < Math.min(document.documentElement.scrollHeight, maxHeight); y += window.innerHeight) {
      window.scrollTo({ top: y, behavior: 'instant' });
      await new Promise(resolve => setTimeout(resolve, pause));
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, MAX_PAGE_PICTURE_HEIGHT_PX, SCROLL_PAUSE_MS);
}

// Stops sliders, so the before and after pictures show the same slide.
// Without this, a fix can look wrong only because another slide is shown.
async function stopSliders(page) {
  // First stop the automatic movement of Swiper, a popular slider, and let a
  // slide that is moving right now arrive. Stopping halfway leaves empty places.
  await page.evaluate(() => {
    for (const { swiper } of document.querySelectorAll('.swiper, .swiper-container')) {
      if (swiper && swiper.autoplay && swiper.autoplay.stop) swiper.autoplay.stop();
    }
  });
  await new Promise(resolve => setTimeout(resolve, SLIDE_SETTLE_MS));

  await page.evaluate(() => {
    // Other sliders move on a timer: cancel every timer the page has started.
    // Timer numbers count up, so the newest number tells us where to stop.
    const newestTimer = setTimeout(() => {}, 0);
    for (let id = 1; id <= newestTimer; id++) clearTimeout(id); // also cancels setInterval
    // Swiper also jumps to a slide that gets focus, which our focus check does.
    // Its functions that move slides are replaced by one that does nothing.
    const MOVING_FUNCTIONS = ['slideTo', 'slideToLoop', 'slideNext', 'slidePrev', 'slideReset', 'slideToClosest', 'loopFix', 'setTranslate', 'translateTo'];
    for (const { swiper } of document.querySelectorAll('.swiper, .swiper-container')) {
      if (!swiper) continue;
      for (const name of MOVING_FUNCTIONS) swiper[name] = () => swiper;
    }
    // Remember how far every sideways-scrolling area is scrolled right now.
    window.savedSidewaysScroll = Array.from(document.querySelectorAll('body *'))
      .filter(element => element.scrollWidth > element.clientWidth)
      .map(element => ({ element, left: element.scrollLeft }));
    // Remember the order of the slides, and how far Swiper has moved the row.
    window.savedSlideRows = Array.from(document.querySelectorAll('.swiper-wrapper'))
      .map(row => ({ row, slides: Array.from(row.children), transform: row.style.transform }));
  });
}

// Puts sliders back where stopSliders found them. Chrome scrolls a hidden slide
// into view when something in it gets focus, which our focus check does.
async function restoreSliders(page) {
  await page.evaluate(() => {
    for (const { row, slides, transform } of window.savedSlideRows || []) {
      const isReordered = slides.some((slide, index) => row.children[index] !== slide);
      if (isReordered) row.append(...slides);
      row.style.transitionDuration = '0ms'; // jump back, do not slide back
      row.style.transform = transform;
    }
    for (const { element, left } of window.savedSidewaysScroll || []) {
      if (element.scrollLeft !== left) element.scrollTo({ left, behavior: 'instant' });
    }
  });
}

// Covers content from other websites, mostly adverts, with grey boxes. Chrome
// does not always draw it far down the page, so it could be missing in one of
// the two pictures and make a fix look harmful. Returns the boxes, to remove them.
async function coverEmbeddedContent(page) {
  return page.evaluateHandle(() => {
    const MIN_SIDE_PX = 20; // smaller frames are invisible helpers
    const boxes = [];
    for (const iframe of document.querySelectorAll('iframe')) {
      // The site's own frames have an address on the same site. Adverts have an
      // address elsewhere, or none: ad scripts often write into an empty frame.
      const address = iframe.getAttribute('src');
      const isOwnContent = Boolean(address) && new URL(address, document.baseURI).origin === window.location.origin;
      const box = iframe.getBoundingClientRect();
      const isShown = box.width >= MIN_SIDE_PX && box.height >= MIN_SIDE_PX &&
        iframe.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      if (isOwnContent || !isShown) continue;
      const div = document.createElement('div');
      div.textContent = 'Advert or embedded content';
      // One layer below the red and green frames, so those stay visible.
      div.style.cssText = 'position:absolute;z-index:2147483646;box-sizing:border-box;display:flex;align-items:center;justify-content:center;' +
        'overflow:hidden;background:#E8EAED;color:#3C4043;border:1px solid #BDC1C6;font:16px Arial,sans-serif;text-align:center' +
        ';left:' + (box.x + window.scrollX) + 'px;top:' + (box.y + window.scrollY) + 'px;width:' + box.width + 'px;height:' + box.height + 'px';
      document.documentElement.appendChild(div);
      boxes.push(div);
    }
    return boxes;
  });
}

// Takes a picture again until two in a row are the same. Chrome sometimes
// needs a moment to draw pictures that are far down the page, and would
// otherwise leave empty places in the report.
async function takeStablePicture(page, options) {
  let previous = Buffer.from(await page.screenshot(options));
  for (let tries = 1; tries < MAX_PICTURE_TRIES; tries++) {
    await new Promise(resolve => setTimeout(resolve, FOCUS_SETTLE_MS));
    const current = Buffer.from(await page.screenshot(options));
    if (current.equals(previous)) return current;
    previous = current;
  }
  return previous; // something keeps moving, such as an animated advert
}

// Takes a picture of the entire page, with a frame around the given elements.
// Returns { strips, isCut }: JPEG pictures from top to bottom, and whether the
// page was too long to show completely. Returns null if it did not work: the
// rest of the report is still useful without it.
async function takeWholePagePicture(page, handles, frameColour) {
  const frames = [];
  let covers = null;
  let hidden = null;
  try {
    await page.evaluate(() => {
      if (document.activeElement) document.activeElement.blur();
      window.scrollTo({ top: 0, behavior: 'instant' });
    });
    await restoreSliders(page);
    await new Promise(resolve => setTimeout(resolve, FOCUS_SETTLE_MS));
    hidden = await hideOverlays(page, handles);
    covers = await coverEmbeddedContent(page);
    for (const handle of handles) {
      const isShown = await handle.evaluate(element => element.isConnected && element.getBoundingClientRect().width > 0);
      if (isShown) frames.push(await addFrame(page, await handle.evaluate(readVisibleBox), frameColour));
    }
    const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight);
    const shownHeight = Math.min(pageHeight, MAX_PAGE_PICTURE_HEIGHT_PX);
    const strips = [];
    for (let y = 0; y < shownHeight; y += PAGE_STRIP_HEIGHT_PX) {
      const clip = { x: 0, y, width: VIEWPORT.width, height: Math.min(PAGE_STRIP_HEIGHT_PX, shownHeight - y) };
      strips.push(await takeStablePicture(page, { clip, type: 'jpeg', quality: PAGE_PICTURE_QUALITY }));
    }
    return { strips, isCut: pageHeight > shownHeight };
  } catch (error) {
    console.log('WARNING: no picture of the whole page (' + error.message + ').');
    return null;
  } finally {
    for (const frame of frames) await frame.evaluate(div => div.remove()).catch(() => {});
    if (covers) await covers.evaluate(boxes => boxes.forEach(box => box.remove())).catch(() => {});
    if (hidden) await showOverlays(hidden).catch(() => {});
  }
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

  await runFixScript(page, fix);
  const result = handle
    ? await handle.evaluateHandle(applyFixInPage, fix)
    : await page.evaluateHandle(fixToApply => window.applyFixInPage(null, fixToApply), fix);
  const after = await recordState(page, handle ? result.asElement() : null, COLOUR_AFTER, withFocus);

  // fixedElement: the element after the fix, for the picture of the whole page.
  return { ...judgeFix(finding.ruleId, before, after), before, after, fixedElement: handle ? result.asElement() : null };
}

// Compares the findings before and after a fix.
// Worked = the same rule no longer complains here, and no other rule started to.
function judgeFix(ruleId, before, after) {
  const rulesBefore = new Set(before.findings.map(item => item.ruleId));
  const newProblems = after.findings.filter(item => !rulesBefore.has(item.ruleId));
  const countRule = state => state.findings.filter(item => item.ruleId === ruleId).length;
  let status = 'WORKS';
  let detail = 'The scanner no longer reports this problem.';
  if (countRule(before) === 0) {
    status = 'NOT TESTED';
    detail = 'The scanner did not report this problem on the reopened page, so there was nothing to compare.';
  } else if (countRule(after) >= countRule(before)) {
    status = 'DOES NOT WORK';
    detail = 'Still reported: ' + after.findings.find(item => item.ruleId === ruleId).message;
  } else if (newProblems.length > 0) {
    status = 'CAUSES A NEW PROBLEM';
    detail = newProblems.map(item => item.ruleId + ': ' + item.message).join(' ');
  }
  return { status, detail };
}

// ---------------------------------------------------------------------
// Trying a fix inside a menu or popup
// ---------------------------------------------------------------------

// Adds fixes to a fresh page: styles and scripts right away, and changes to an
// element as soon as it exists. Returns a function that does the last ones
// after the menu is open, because some elements are only made at that moment.
function prepareFixes(page, jobs) {
  const waiting = new Set();
  const changeElements = async () => {
    for (const job of [...waiting]) {
      const handle = job.finding.selector ? await page.$(job.finding.selector) : null;
      if (!handle) continue;
      const changed = await handle.evaluateHandle(applyFixInPage, { attributes: job.fix.attributes, fixedHtml: job.fix.fixedHtml });
      // A replaced element may no longer match the selector of the finding.
      await changed.evaluate(element => { window.changedElement = element; });
      waiting.delete(job);
    }
  };
  return {
    addEarly: async () => {
      waiting.clear();
      for (const job of jobs) {
        if (job.fix.css) await page.addStyleTag({ content: job.fix.css });
        await runFixScript(page, job.fix);
        if (job.fix.attributes || job.fix.fixedHtml) waiting.add(job);
      }
      await changeElements();
    },
    addLate: changeElements
  };
}

// Opens the menu or popup of a finding on a fresh page, with the given fixes.
async function openStateWithFixes(page, session, state, jobs) {
  const fixes = prepareFixes(page, jobs);
  await openState(page, state, session, async () => {
    await rememberStartOverlays(page);
    await fixes.addEarly();
  });
  await fixes.addLate();
}

// The smallest area that contains both areas. One of them may be missing.
function joinAreas(first, second) {
  if (!first || !second) return first || second;
  const x = Math.min(first.x, second.x);
  const y = Math.min(first.y, second.y);
  return {
    x, y,
    width: Math.max(first.x + first.width, second.x + second.width) - x,
    height: Math.max(first.y + first.height, second.y + second.height) - y
  };
}

// Takes a picture while a menu or popup is open. Nothing is clicked, unfocused
// or scrolled further than needed, because that could close it.
// For a keyboard check it shows the popup together with the element that has the
// focus, with a frame around that one; otherwise a close-up of the element.
async function takeStatePicture(page, finding, handle, frameColour) {
  let target = handle;
  if (finding.check && finding.check.action === 'expectFocusIn') {
    const focused = (await page.evaluateHandle(() => (document.activeElement === document.body ? null : document.activeElement))).asElement();
    target = focused || handle;
  }
  if (!finding.check && handle) {
    await handle.evaluate(element => element.scrollIntoView({ block: 'nearest', behavior: 'instant' }));
    if (finding.ruleId === FOCUS_RULE_ID) await handle.evaluate(element => element.focus({ preventScroll: true, focusVisible: true }));
  }
  await new Promise(resolve => setTimeout(resolve, FOCUS_SETTLE_MS));
  const area = target ? await getPictureArea(target) : null;
  if (!area && !finding.check) return null; // nothing to show
  // Chrome must not make the window larger for the picture: a menu can close then.
  const options = { captureBeyondViewport: false }; // the whole screen, for example when the popup is closed
  if (finding.check) {
    const checkArea = joinAreas(area, handle ? await getPictureArea(handle) : null);
    if (checkArea) options.clip = widenPictureArea(checkArea, MIN_CHECK_PICTURE_WIDTH_PX, MIN_CHECK_PICTURE_HEIGHT_PX);
  } else {
    options.clip = widenPictureArea(area);
  }

  const hidden = await hideOverlays(page, [handle, target].filter(Boolean));
  try {
    const plain = Buffer.from(await page.screenshot(options));
    if (!area) return { plain, framed: plain }; // for example a popup that is closed now
    const frame = await addFrame(page, await target.evaluate(readVisibleBox), frameColour);
    const framed = Buffer.from(await page.screenshot(options));
    await frame.evaluate(div => div.remove());
    return { plain, framed };
  } finally {
    await showOverlays(hidden);
  }
}

// Collects everything the report shows while the menu or popup is open.
// allFindings is everything reported on the page at that moment.
async function recordOpenState(page, finding, frameColour) {
  // The check comes first: everything after it can move the focus.
  const isFailing = finding.check ? !(await passesCheck(page, finding)) : false;
  const handle = (await page.$(finding.selector)) || (await page.evaluateHandle(() => window.changedElement || null)).asElement();
  const isShown = Boolean(handle) && await handle.evaluate(element => element.checkVisibility({ checkVisibilityCSS: true }));
  const picture = await takeStatePicture(page, finding, handle, frameColour);
  const html = handle ? await handle.evaluate(element => element.outerHTML) : '';
  const announcement = handle && !finding.check ? await getAnnouncement(page, handle) : null;
  const { findings: allFindings } = await checkCurrentPage(page);
  const findings = handle ? await handle.evaluate(keepFindingsForElement, allFindings) : [];
  // A failed keyboard check counts as a finding of its rule, like the others.
  if (isFailing) findings.push({ ruleId: finding.ruleId, message: finding.message });
  return { findings, allFindings, isFailing, isShown, html, announcement, picture };
}

// Tries one fix for a problem inside a menu or popup: once without the fix and
// once with it, each time on a fresh page.
async function tryStateFix(page, session, state, fix, finding) {
  await openStateWithFixes(page, session, state, []);
  const before = await recordOpenState(page, finding, COLOUR_BEFORE);
  if (!before.html) return { status: 'NOT TESTED', detail: 'The page changed since the scan, so this element was not found.' };
  let after;
  try {
    await openStateWithFixes(page, session, state, [{ fix, finding }]);
    after = await recordOpenState(page, finding, COLOUR_AFTER);
  } catch (error) {
    return { status: 'DOES NOT WORK', detail: 'With this fix: ' + error.message, before, after: before };
  }
  // Something that does not open anymore has no problems either: that is not a fix.
  const mustBeHidden = finding.check && finding.check.action === 'expectHidden';
  if (before.isShown && !after.isShown && !mustBeHidden) {
    return { status: 'DOES NOT WORK', detail: 'With this fix, this part is not shown anymore.', before, after };
  }
  return { ...judgeFix(finding.ruleId, before, after), before, after };
}

// Opens every menu and popup in the report with all fixes together, and counts
// which of their problems are gone.
async function recheckStates(page, session, report, jobs, results) {
  const recheck = { solved: 0, remaining: 0, untested: 0 };
  const isReported = (finding, seen) => (finding.check ? seen.isFailing
    : seen.allFindings.some(item => item.ruleId === finding.ruleId && item.selector === finding.selector));

  // The findings of one state are checked together.
  const groups = new Map();
  for (const finding of listReportFindings(report, jobs.map(job => job.fix))) {
    const state = getState(report, finding);
    if (state) groups.set(state, [...(groups.get(state) || []), finding]);
  }
  for (const [state, findings] of groups) {
    try {
      // What was there before the fixes is often known from testing one of them.
      const tested = results.find(result => findings.includes(result.finding) && result.outcome.before);
      let before = tested && tested.outcome.before;
      if (!before) {
        await openStateWithFixes(page, session, state, []);
        before = await recordOpenState(page, findings[0], COLOUR_BEFORE);
      }
      await openStateWithFixes(page, session, state, jobs);
      const after = await recordOpenState(page, findings[0], COLOUR_AFTER);
      for (const finding of findings) {
        if (!isReported(finding, before)) recheck.untested++;
        else if (isReported(finding, after)) recheck.remaining++;
        else recheck.solved++;
      }
    } catch (error) {
      console.log('WARNING: ' + error.message);
      recheck.untested += findings.length;
    }
  }
  return recheck;
}

// ---------------------------------------------------------------------
// A page without problems
// ---------------------------------------------------------------------

// Says if there is nothing to fix: the scan found nothing, or a person or
// agent reviewed the findings (review.md) and left the list of fixes empty.
function hasNoProblems(report, folder) {
  if (report.findings.length === 0) return true;
  const fixesFile = path.join(folder, 'fixes.json');
  if (!fs.existsSync(fixesFile)) return false;
  const fixes = JSON.parse(fs.readFileSync(fixesFile, 'utf8'));
  if (!Array.isArray(fixes) || fixes.length > 0) return false;
  if (!fs.existsSync(path.join(folder, 'review.md'))) {
    throw new Error('fixes.json is empty, but nobody reviewed the ' + report.findings.length + ' findings yet (review.md is missing).');
  }
  return true;
}

// Writes the one-page "No problems found" report. Stops when there is a sign
// that the scan did not see the real page, because then "no problems" is wrong.
async function writeNoProblemsReport(report, folder) {
  if (report.httpStatus >= FIRST_ERROR_STATUS) throw new Error('The website answered with error ' + report.httpStatus + ', so the real page was not checked.');
  if (!report.checksRun.some(check => check.status === 'done')) throw new Error('None of the checks could run on this page.');

  const { page } = await openTab(report.session && report.session.name);
  await page.setViewport(VIEWPORT);
  await page.setBypassCSP(true);
  await openAddressInTab(page, report.finalUrl);
  const wordCount = await page.evaluate(() => document.body.innerText.split(/\s+/).filter(Boolean).length);
  if (wordCount < MIN_PAGE_WORDS) throw new Error('The page has only ' + wordCount + ' words. It may be an error or a robot check: look at it before you report "no problems".');
  if (report.requestedUrl && report.requestedUrl !== report.finalUrl) console.log('NOTE: the website sent us from ' + report.requestedUrl + ' to ' + report.finalUrl + '. Check that this is the page you wanted.');

  await new Promise(resolve => setTimeout(resolve, SLIDE_SETTLE_MS)); // late pictures and fonts
  await coverEmbeddedContent(page);
  const picture = Buffer.from(await page.screenshot({ type: 'jpeg', quality: PAGE_PICTURE_QUALITY }));
  const pdfPath = path.join(folder, 'no-problems-report.pdf');
  const hasPdf = await savePdf(renderNoProblemsPage(report, picture), '', pdfPath);
  console.log('No confirmed problems on ' + report.finalUrl + (hasPdf ? '\nPDF: ' + pdfPath : ''));
}

// ---------------------------------------------------------------------
// The main job
// ---------------------------------------------------------------------

// Checks the whole page and returns what is reported now, as "rule selector".
async function listReportedProblems(page) {
  const { findings } = await page.evaluate(BROWSER_CHECKS_SOURCE);
  return new Set(findings.map(finding => finding.ruleId + ' ' + finding.selector));
}

// Every finding that the report counts: the one of each fix, and those in sameAs.
function listReportFindings(report, fixes) {
  return fixes.flatMap(fix => [fix.id, ...(fix.sameAs || [])]).map(id => report.findings.find(item => item.id === id));
}

// Counts what happened to every issue in the report after all the changes.
// Issues inside menus and popups are counted by recheckStates.
// An issue that was already missing before the changes proves nothing, so it
// is counted as untested.
function countRecheck(report, fixes, reportedBefore, reportedAfter) {
  const recheck = { solved: 0, remaining: 0, untested: 0 };
  for (const finding of listReportFindings(report, fixes).filter(item => !getState(report, item))) {
    const key = finding.ruleId + ' ' + finding.selector;
    if (!reportedBefore.has(key)) recheck.untested++;
    else if (reportedAfter.has(key)) recheck.remaining++;
    else recheck.solved++;
  }
  return recheck;
}

// Saves the report as a PDF too, pictures included. Returns true if it worked.
// The HTML report is already saved, so a PDF problem is only a warning.
// headerText is repeated in small grey letters at the top of every page.
async function savePdf(html, headerText, pdfPath) {
  try {
    const pdfBytes = await printHtmlToPdf(html, headerText);
    fs.writeFileSync(pdfPath, pdfBytes);
    return true;
  } catch (error) {
    // For example the old PDF is still open in a PDF viewer, which locks the file.
    console.log('WARNING: the PDF could not be saved (' + error.message + '). If ' + pdfPath + ' is open, close it and run this again.');
    return false;
  }
}

// Tries every fix, writes the report and prints a short result list.
async function main() {
  try {
    const scanNumber = process.argv[2];
    if (!scanNumber) throw new Error('Usage: node src/fix-report.js <scan number>');
    const { report, folder } = loadScan(scanNumber);
    report.undecidedCount = readUndecidedCount(folder);
    if (hasNoProblems(report, folder)) {
      await writeNoProblemsReport(report, folder);
      return;
    }
    const fixes = readFixes(report, path.join(folder, 'fixes.json'));

    // Open the page the same way as the scanner does, logged in again
    // with the same saved session if the scan used one.
    const { page, session } = await openTab(report.session && report.session.name);
    await page.setViewport(VIEWPORT);
    await page.setBypassCSP(true);
    const { note } = await openAddressInTab(page, report.finalUrl);
    if (note) console.log('NOTE: ' + note);
    await page.keyboard.press('Tab');
    await page.evaluate('window.applyFixInPage = ' + applyFixInPage.toString());

    // Find every element first: a fix can change the position of others.
    // Problems inside menus and popups come later, each on a fresh page.
    const jobs = [];
    const stateJobs = [];
    for (const fix of fixes) {
      const finding = report.findings.find(item => item.id === fix.id);
      const state = getState(report, finding);
      if (state) stateJobs.push({ fix, finding, state });
      else jobs.push({ fix, finding, handle: finding.selector ? await page.$(finding.selector) : null });
    }
    const printResult = ({ fix, finding, outcome }) => console.log('Finding ' + fix.id + ' (' + finding.ruleId + '): ' + outcome.status + '. ' + outcome.detail);

    // The entire page before any fix, with a frame around each problem.
    await loadLatePictures(page);
    await stopSliders(page).catch(error => console.log('WARNING: moving sliders were not stopped (' + error.message + ').'));
    await rememberOpenMenus(page);
    const wholePage = { before: await takeWholePagePicture(page, jobs.map(job => job.handle).filter(Boolean), COLOUR_BEFORE) };

    const reportedBefore = await listReportedProblems(page);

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
      printResult(results[results.length - 1]);
    }

    // CSS works for the whole page, so it also belongs in the "After" picture
    // when its own element was not found, or is inside a closed menu or popup.
    for (const { fix, finding } of [...jobs.filter(job => job.finding.selector && !job.handle), ...stateJobs].filter(job => job.fix.css)) {
      await page.addStyleTag({ content: fix.css }).catch(error => console.log('WARNING: the CSS for finding ' + finding.id + ' was not added (' + error.message + ').'));
    }
    // All changes are on the page now: check every issue of the report again.
    const recheck = countRecheck(report, fixes, reportedBefore, await listReportedProblems(page));
    const fixedElements = results.filter(({ outcome }) => outcome.status === 'WORKS' && outcome.fixedElement).map(({ outcome }) => outcome.fixedElement);
    await loadLatePictures(page); // so Chrome has drawn the whole page again
    wholePage.after = await takeWholePagePicture(page, fixedElements, COLOUR_AFTER);

    // Now the problems inside menus and popups. The page above is not needed anymore.
    for (const { fix, finding, state } of stateJobs) {
      const outcome = await tryStateFix(page, session, state, fix, finding).catch(error => ({ status: 'NOT TESTED', detail: error.message }));
      results.push({ fix, finding, outcome, stateLabel: state.label });
      printResult(results[results.length - 1]);
    }
    if (report.states || report.flow) {
      const statesRecheck = await recheckStates(page, session, report, [...jobs, ...stateJobs], results);
      for (const key of Object.keys(recheck)) recheck[key] += statesRecheck[key];
    }
    console.log('All fixes together: ' + recheck.solved + ' issues gone, ' + recheck.remaining + ' still reported, ' + recheck.untested + ' could not be tested.');

    // One report per scan: trying improved fixes replaces the earlier report.
    const reportPath = path.join(folder, 'fix-report.html');
    // With only problems inside menus and popups, both pictures of the page would be the same.
    if (jobs.length === 0) Object.assign(wholePage, { before: null, after: null });
    const html = renderReportPage(report, results, wholePage, recheck);
    fs.writeFileSync(reportPath, html);
    const pdfPath = path.join(folder, 'fix-report.pdf');
    const hasPdf = await savePdf(html, 'Accessibility report · ' + new URL(report.finalUrl).host, pdfPath);
    // The one-page summary as a file of its own, for managers. It has no header
    // text: on a single page that would only repeat the title.
    const managerPdfPath = path.join(folder, 'manager-report.pdf');
    const hasManagerPdf = await savePdf(renderReportPage(report, results, wholePage, recheck, true), '', managerPdfPath);
    console.log('\nPage: ' + report.finalUrl + '\nReport: ' + reportPath + (hasPdf ? '\nPDF: ' + pdfPath : '') +
      (hasManagerPdf ? '\nManager PDF: ' + managerPdfPath : ''));
  } catch (error) {
    console.error('Fix report failed: ' + error.message);
    process.exitCode = 1;
  } finally {
    await closeBrowser(); // otherwise Chrome keeps the process alive
  }
}

main();
