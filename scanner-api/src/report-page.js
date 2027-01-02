// =====================================================================
// report-page.js
// ---------------------------------------------------------------------
// Builds the report that is sent to the client, as one HTML page. It is
// used for both fix-report.html and fix-report.pdf (see fix-report.js):
//   1. one page for managers: counts, what to fix first, effort, next steps
//   2. a table of all problems, and what the report covers
//   3. one section per problem, with pictures and the code to change
//   4. the entire page before and after the changes
// A page without problems gets a one-page report instead (renderNoProblemsPage).
// Part 1 is also made as a report of its own, for managers who want one page.
// The client does not know our tools, so the text has no scan numbers,
// finding ids or agent names.
// =====================================================================

// Longest piece of HTML shown in the report (characters).
const MAX_HTML_SHOWN = 350;

// Attribute values longer than this (icon drawings, inline pictures) are cut.
const MAX_ATTRIBUTE_SHOWN = 120;

// Text contrast below this is hard to read for many people: it even fails
// the lower WCAG limit, which is meant for large text.
const VERY_LOW_CONTRAST = 3;

// Contrast that reaches this share of the required value is a near miss.
const NEAR_MISS_SHARE = 0.85;

// The three levels, most serious first. They are our own order of work:
// WCAG itself has no such levels, and the report says so.
const SEVERITIES = [
  { key: 'major', label: 'Major', meaning: 'Some people may not be able to read or use this part. Fix first.' },
  { key: 'medium', label: 'Medium', meaning: 'This part is hard to read or use for some people.' },
  { key: 'minor', label: 'Minor', meaning: 'Just below the standard, or a small effect. Fix when convenient.' }
];

// Rules whose problems always get the same level. Rules that are not
// listed here or in getSeverity() are "medium".
const SEVERITY_BY_RULE = {
  '1.4.4': 'major', // zoom is blocked
  '2.1.1': 'major', // something does not work with the keyboard
  '2.1.2': 'major', // keyboard users cannot get out of a part
  '2.4.7': 'major', // keyboard users cannot see where they are
  '3.3.8': 'major', // pasting a password is blocked
  '4.1.2': 'major', // screen readers cannot say what a control is
  '1.3.5': 'minor'  // autocomplete is missing
};

// Plain names for the chart on the manager page. Rules that mean the same to
// a manager share a name. A rule that is not listed here is shown as "Other".
const KIND_BY_RULE = {
  '1.1.1': 'Images without a good description',
  '1.3.1': 'Unclear page structure',
  '1.3.5': 'Forms hard to fill in',
  '1.4.3': 'Text hard to read',
  '1.4.4': 'Zoom is blocked',
  '1.4.13': 'Hard to use with a keyboard',
  '2.1.1': 'Hard to use with a keyboard',
  '2.1.2': 'Hard to use with a keyboard',
  '2.4.2': 'Page title or language',
  '2.4.3': 'Hard to use with a keyboard',
  '2.4.4': 'Missing or unclear names',
  '2.4.7': 'Keyboard position not visible',
  '2.5.3': 'Missing or unclear names',
  '2.5.8': 'Too small to tap',
  '3.1.1': 'Page title or language',
  '3.3.2': 'Missing or unclear names',
  '3.3.8': 'Forms hard to fill in',
  '4.1.2': 'Missing or unclear names'
};

// What each check means in plain words, for the "No problems found" report.
// The keys are the names in browser-checks.js. A name that is not listed here
// is shown as it is, without the rule numbers.
const PLAIN_CHECK_NAMES = {
  'Images have text alternatives (1.1.1)': 'Images have a description',
  'Form fields have labels (1.3.1, 3.3.2, 4.1.2)': 'Form fields have a name',
  'Text colour contrast (1.4.3)': 'Text is easy to see on its background',
  'Zoom is not blocked (1.4.4)': 'Visitors can zoom in',
  'Page has a title (2.4.2)': 'The page has a title',
  'Links have meaningful text (2.4.4)': 'Links say where they go',
  'Keyboard focus is visible (2.4.7)': 'Keyboard users can see where they are',
  'Targets are large enough (2.5.8)': 'Buttons and links are large enough to tap',
  'Visible label is in the name (2.5.3)': 'Voice control can use the visible names',
  'Page language is set (3.1.1)': 'The page language is set',
  'Personal fields use autocomplete (1.3.5)': 'Browsers can fill in personal details',
  'Heading structure (1.3.1)': 'Headings have a clear structure',
  'ARIA is valid and controls have names (4.1.2)': 'Buttons and controls have a name',
  'Login fields allow paste (3.3.8)': 'Passwords can be pasted'
};

// How many problems the manager page lists under "Fix these first".
const TOP_PROBLEMS_SHOWN = 5;

// With more problems than this, the manager page has no room for tall pictures.
const MAX_PROBLEMS_FOR_TALL_EXAMPLE = 3;

// How much work a fix is. The words differ from the levels on purpose, so
// nobody mixes them up. fix-advisor picks one of these keys for each fix.
const EFFORTS = {
  small: { label: 'Small', meaning: 'a simple change in one place' },
  moderate: { label: 'Moderate', meaning: 'more than one place, a script, or a visible design change' },
  large: { label: 'Large', meaning: 'a part of the page must be rebuilt' }
};

// Who has to work on a fix. fix-advisor picks one or more of these keys.
const PEOPLE = { developer: 'Developer', designer: 'Designer', content: 'Content team' };

// Decides the level of one finding with fixed rules, so the same problem
// always gets the same level in every report.
// measured (optional) = [contrast, needed contrast], for text over a picture
// or gradient that the scanner could not measure but a person did.
function getSeverity(finding, measured) {
  if (finding.ruleId === '1.4.3') {
    // The scanner writes the values in its message: "Low contrast 3.01:1 (needs 4.5:1)".
    const values = /contrast ([\d.]+):1 \(needs ([\d.]+):1\)/.exec(finding.message);
    if (!values && !measured) return 'medium'; // nobody measured it
    const [ratio, needed] = values ? [Number(values[1]), Number(values[2])] : measured;
    if (ratio / needed >= NEAR_MISS_SHARE) return 'minor';
    return ratio < VERY_LOW_CONTRAST ? 'major' : 'medium';
  }
  // A picture without any alt text is worse than one with a poor alt text.
  if (finding.ruleId === '1.1.1') return finding.type === 'error' ? 'major' : 'medium';
  // A link without a name is worse than one with an unclear name.
  if (finding.ruleId === '2.4.4') return /no text/i.test(finding.message) ? 'major' : 'medium';
  // Heading order is a small problem; other structure problems are not.
  if (finding.ruleId === '1.3.1' && /heading/i.test(finding.message)) return 'minor';
  return SEVERITY_BY_RULE[finding.ruleId] || 'medium';
}

// Prepares the problems for the report: adds the level and the number of
// places, and puts the most serious and most frequent problems first.
function prepareProblems(report, results) {
  const rank = key => SEVERITIES.findIndex(severity => severity.key === key);
  const problems = results.map(result => {
    // Every issue has its own level; the problem gets the most serious one.
    const { id: firstId, sameAs = [], measured = {} } = result.fix;
    const levels = [firstId, ...sameAs].map(id => getSeverity(report.findings.find(finding => finding.id === id), measured[id]));
    const severity = levels.reduce((worst, level) => (rank(level) < rank(worst) ? level : worst));
    return { ...result, severity, levels, places: levels.length };
  });
  return problems.sort((first, second) => rank(first.severity) - rank(second.severity) || second.places - first.places);
}

// ---------------------------------------------------------------------
// Small building blocks
// ---------------------------------------------------------------------

// Makes text safe to show, so HTML from the scanned page is not run.
function escapeHtml(text) {
  return String(text ?? '').replace(/[&<>"']/g, char => '&#' + char.charCodeAt(0) + ';');
}

// "1 place", "3 places"
function countOf(count, word) {
  return count + ' ' + word + (count === 1 ? '' : 's');
}

// How many issues of each level a problem has, e.g. "8 major, 7 medium".
// Empty when all its issues have the same level.
function describeLevels(levels) {
  const parts = SEVERITIES
    .map(({ key }) => ({ key, count: levels.filter(level => level === key).length }))
    .filter(({ count }) => count > 0);
  return parts.length > 1 ? parts.map(({ key, count }) => count + ' ' + key).join(', ') : '';
}

// The coloured level label. The level is also written as text, because
// colour alone does not work for colour-blind readers or black-and-white print.
function renderSeverity(key) {
  return '<span class="level ' + key + '">' + SEVERITIES.find(severity => severity.key === key).label + '</span>';
}

// Shortens HTML for reading: no line breaks, no very long attribute values.
function shortenHtml(html) {
  const longValue = new RegExp('="[^"]{' + MAX_ATTRIBUTE_SHOWN + ',}"', 'g');
  const compact = String(html || '').replace(/\s+/g, ' ').replace(longValue, '="…"').trim();
  return compact.length > MAX_HTML_SHOWN ? compact.slice(0, MAX_HTML_SHOWN) + ' …' : compact;
}

// A titled block of code.
function renderCode(title, code) {
  return code ? '<h3>' + title + '</h3><pre tabindex="0"><code>' + escapeHtml(code) + '</code></pre>' : '';
}

// One picture with its caption; the image is stored inside the page itself.
function renderPicture(picture, label, title) {
  return '<figure class="col-md-6"><figcaption>' + label + '</figcaption><img class="img-fluid border" alt="' +
    escapeHtml(label + ' the change: ' + title) + '" src="data:image/png;base64,' + picture.framed.toString('base64') + '"></figure>';
}

// Who notices a change that cannot be seen in the pictures. The purpose of
// a form field (1.3.5) is read by browsers too, not only by screen readers.
function describeInvisibleChange(ruleId) {
  if (KIND_BY_RULE[ruleId] === 'Hard to use with a keyboard') return 'The difference is for people who use a keyboard.';
  return ruleId === '1.3.5'
    ? 'The difference is for browsers and assistive tools: they no longer have to guess what the box is for.'
    : 'The difference is for people who use a screen reader.';
}

// The pictures of one problem. One is enough when the change is not visible.
function renderPictures({ before, after }, title, ruleId) {
  if (!before || !before.picture) return '';
  if (!after.picture || before.picture.plain.equals(after.picture.plain)) {
    return '<div class="row">' + renderPicture(before.picture, 'Now', title) + '</div>' +
      '<p class="muted">It looks the same after the change. ' + describeInvisibleChange(ruleId) + '</p>';
  }
  return '<div class="row">' + renderPicture(before.picture, 'Before', title) + renderPicture(after.picture, 'After', title) + '</div>';
}

// Says in plain words whether the suggested change was tested.
function describeTest(status) {
  if (status === 'WORKS') return 'We tried this change on a copy of the page and the problem was gone.';
  if (status === 'NOT TESTED') return 'We could not try this change by itself, because this part of the page changes each time it opens. Please check it by eye after the change.';
  return 'This change did not fully solve the problem in our test. It is a starting point for your developer.';
}

// ---------------------------------------------------------------------
// The parts of the report
// ---------------------------------------------------------------------

// The number boxes at the top: all problems, then one box per level.
function renderCounts(problems) {
  const allLevels = problems.flatMap(problem => problem.levels);
  const boxes = SEVERITIES.map(({ key, label }) => {
    const count = allLevels.filter(level => level === key).length;
    return '<div class="count ' + key + '"><strong>' + count + '</strong>' + label + '</div>';
  });
  return '<div class="counts"><div class="count all"><strong>' + allLevels.length + '</strong>Total issues</div>' + boxes.join('') + '</div>';
}

// What each level means.
function renderLevelMeanings() {
  return '<ul class="meanings">' + SEVERITIES.map(({ key, meaning }) => '<li>' + renderSeverity(key) + ' ' + meaning + '</li>').join('') + '</ul>';
}

// The effort of one fix and who does it, e.g. "Small" and "Developer, designer".
// A dash when fixes.json does not say it.
function describeEffort(fix) {
  return fix.effort ? EFFORTS[fix.effort].label : '–';
}
function describePeople(fix) {
  const names = (fix.who || []).map(key => PEOPLE[key]).join(', ');
  return names ? names.charAt(0) + names.slice(1).toLowerCase() : '–';
}

// How many problems need which effort, e.g. "11 small, 5 moderate".
function renderEffortTotals(problems) {
  const parts = Object.entries(EFFORTS)
    .map(([key, { label, meaning }]) => ({ label, meaning, count: problems.filter(({ fix }) => fix.effort === key).length }))
    .filter(({ count }) => count > 0);
  if (parts.length === 0) return ''; // an older fixes.json without efforts
  return '<h2>How much work is it?</h2><ul>' +
    parts.map(({ label, meaning, count }) => '<li><strong>' + label + ': ' + countOf(count, 'problem') + '</strong> (' + meaning + ')</li>').join('') +
    '</ul><p class="muted">This is our estimate. Your own team should confirm it.</p>';
}

// What our test says about the result. recheck counts the listed issues after
// all changes were made together: { solved, remaining, untested }.
function renderExpectedResult(recheck) {
  if (!recheck) return '';
  const total = recheck.solved + recheck.remaining + recheck.untested;
  return '<h2>What do you get?</h2><p>We made all the suggested changes together on a copy of the page and checked it again. <strong>' +
    recheck.solved + ' of the ' + countOf(total, 'issue') + (total === 1 ? ' was' : ' were') + ' gone.</strong>' +
    (recheck.remaining ? ' ' + recheck.remaining + ' still needed more work.' : '') +
    (recheck.untested ? ' ' + recheck.untested + ' could not be tested, because that part of the page keeps changing.' : '') + '</p>';
}

// A small bar chart: how many issues there are of each kind, largest first.
// Every bar has its number next to it, so nobody has to read an axis.
function renderKindsChart(problems) {
  const counts = {};
  for (const { finding, places } of problems) {
    const kind = KIND_BY_RULE[finding.ruleId] || 'Other';
    counts[kind] = (counts[kind] || 0) + places;
  }
  const sorted = Object.entries(counts).sort((first, second) => second[1] - first[1]);
  const largest = sorted[0][1];
  return '<h2>What kind of issues?</h2><ul class="chart">' + sorted.map(([kind, count]) =>
    '<li><span class="kind">' + escapeHtml(kind) + '</span><span class="track"><span class="bar" style="width:' + (count / largest * 100).toFixed(1) +
    '%"></span></span><strong>' + count + '</strong></li>').join('') + '</ul>';
}

// One example with pictures: the most serious problem whose tested change can be seen.
function renderExample(problems) {
  const example = problems.find(({ outcome: { status, before, after } }) => status === 'WORKS' &&
    before && before.picture && after.picture && !before.picture.plain.equals(after.picture.plain));
  if (!example) return ''; // for example only screen reader problems
  const { fix, finding, outcome } = example;
  // A keyboard problem needs the whole picture: the popup and where the focus is.
  // There is room for it when the list of problems above is short.
  const isTall = Boolean(finding.check) && problems.length <= MAX_PROBLEMS_FOR_TALL_EXAMPLE;
  return '<h2>One example: before and after</h2><div class="two example' + (isTall ? ' tall' : '') + '">' +
    renderPicture(outcome.before.picture, 'Before', fix.problem) + renderPicture(outcome.after.picture, 'After', fix.problem) + '</div>';
}

// The small photo on a card. Some parts have none, because they keep moving.
function renderCardPhoto({ fix, outcome: { before } }) {
  if (before && before.picture) {
    return '<img class="photo" alt="' + escapeHtml('How it looks now: ' + fix.problem) + '" src="data:image/png;base64,' + before.picture.framed.toString('base64') + '">';
  }
  return '<div class="photo empty"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">' +
    '<rect x="6" y="5" width="12" height="14" rx="1.5"/><path d="M3 8v8M21 8v8"/></svg><span>Moving part, no photo</span></div>';
}

// The most important problems as cards with a photo, for the manager report.
// The level is said once in the heading, or on each card when the levels differ.
function renderProblemCards(top, topIssues, total) {
  const isSameLevel = top.every(({ severity }) => severity === top[0].severity);
  const levelName = isSameLevel ? SEVERITIES.find(({ key }) => key === top[0].severity).label + ' ' : '';
  const cards = top.map(problem => {
    const { fix, severity, places } = problem;
    return '<li class="card-row ' + severity + '">' + renderCardPhoto(problem) +
      '<div class="text"><strong>' + escapeHtml(fix.problem) + '</strong><br>' + escapeHtml(fix.impact || fix.why) +
      '<br>' + (isSameLevel ? '' : renderSeverity(severity) + ' ') + '<span class="muted">' +
      (fix.effort ? describeEffort(fix) + ' work · ' : '') + describePeople(fix) + '</span></div>' +
      '<div class="places"><strong>' + places + '</strong>' + (places === 1 ? 'place' : 'places') + '</div></li>';
  });
  return '<h2>Fix these first: ' + countOf(top.length, levelName + 'problem') + ', ' + topIssues + ' of the ' + countOf(total, 'issue') + '</h2>' +
    '<ol class="cards">' + cards.join('') + '</ol>';
}

// Explains how the issues become problems to fix. "Same cause" is only true when
// there are fewer problems than issues.
function describeProblemCount(issueCount, problemCount) {
  const problemText = '<strong>' + countOf(problemCount, 'problem') + '</strong>';
  if (problemCount === 1) return (issueCount === 1 ? 'There is ' : 'They have the same cause, so there is only ') + problemText + ' to fix.';
  if (problemCount === issueCount) return 'Each one is a separate problem to fix.';
  return 'Many of them have the same cause, so there are only ' + problemText + ' to fix.';
}

// Page 1: everything a manager needs to decide, without any code.
// isAlone = this page is sent without the pages for the developer.
function renderManagerSummary(problems, recheck, isAlone) {
  const total = problems.reduce((sum, { places }) => sum + places, 0);
  const top = problems.slice(0, TOP_PROBLEMS_SHOWN);
  const topIssues = top.reduce((sum, { places }) => sum + places, 0);
  const rows = top.map(({ fix, severity }, index) =>
    '<tr class="' + severity + '"><td>' + (index + 1) + '</td><td>' + renderSeverity(severity) + '</td><td><strong>' + escapeHtml(fix.problem) + '</strong><br>' +
    escapeHtml(fix.why) + '</td><td>' + describeEffort(fix) + '<br><small>' + describePeople(fix) + '</small></td></tr>');
  return '<p>We checked one page of your website. We found <strong>' + countOf(total, 'issue') + '</strong> that can make it hard to read or use for people with disabilities. ' +
    describeProblemCount(total, problems.length) + '</p>' +
    renderCounts(problems) +
    (isAlone ? renderProblemCards(top, topIssues, total) :
    '<h2>Fix these first' + (top.length < problems.length ? ' (they cover ' + topIssues + ' of the ' + total + ' issues)' : '') + '</h2>' +
    '<table><thead><tr><th scope="col">No.</th><th scope="col">Level</th><th scope="col" class="wide">Problem and what it means for visitors</th>' +
    '<th scope="col">Effort, who</th></tr></thead><tbody>' + rows.join('') + '</tbody></table>') +
    '<div class="two"><div>' + renderKindsChart(problems) + '</div><div>' + renderEffortTotals(problems) + '</div></div>' +
    renderExample(problems) +
    '<div class="two"><div>' + renderExpectedResult(recheck) + '</div><div>' +
    '<h2>Next steps</h2><ol><li>Decide which problems to fix. ' + (problems.some(({ severity }) => severity === 'major') ? 'We advise all the Major ones first.' : 'Start at the top of the list.') + '</li>' +
    '<li>' + (isAlone ? 'Give the full report to your developer. It has the exact changes.' : 'Give this report to your developer. The next pages have the exact changes.') + '</li>' +
    '<li>Check the page again after the changes.</li></ol></div></div>' +
    (isAlone ? '<p class="muted">This report covers one page. It is not a full audit or a legal statement of compliance.</p>' : '') +
    '<p class="contact"><strong>Contact:</strong> <span class="blank"></span></p>';
}

// The table with all problems, most serious first.
function renderSummaryTable(problems) {
  const rows = problems.map(({ fix, finding, severity, levels, places }, index) =>
    '<tr class="' + severity + '"><td>' + (index + 1) + '</td><td>' + renderSeverity(severity) + '</td><td>' + escapeHtml(fix.problem) +
    '</td><td>' + places + (describeLevels(levels) ? '<br><small>' + describeLevels(levels) + '</small>' : '') + '</td><td>' + escapeHtml(finding.ruleId + ' ' + finding.rule.name) +
    '</td><td>' + describeEffort(fix) + '<br><small>' + describePeople(fix) + '</small></td></tr>');
  return '<table><thead><tr><th scope="col">No.</th><th scope="col">Level</th><th scope="col">Problem</th><th scope="col">Issues</th>' +
    '<th scope="col">WCAG rule</th><th scope="col">Effort and who</th></tr></thead><tbody>' + rows.join('') + '</tbody></table>';
}

// What the report covers and what it does not, so nobody expects too much.
function renderScope(report, problems) {
  // Items the scanner could not decide and that are not in this report as a problem.
  const reportedIds = new Set(problems.flatMap(({ fix }) => [fix.id, ...(fix.sameAs || [])]));
  const undecided = report.undecidedCount ?? report.findings.filter(finding => finding.type === 'warning' && !reportedIds.has(finding.id)).length;
  return '<h2>About this report</h2><ul>' +
    '<li>It covers one page, as it was on the date above, checked against ' + escapeHtml(report.standard) + ' level ' + escapeHtml(report.targetLevel) + '.</li>' +
    '<li>The changes were tried on a temporary copy. Your website was not changed.</li>' +
    (undecided ? '<li>' + countOf(undecided, 'more item') + (undecided === 1 ? ' needs' : ' need') + ' a check by a person, for example text on top of a picture. ' +
      'They are not counted above.</li>' : '') +
    '<li>The page can have other accessibility problems that are not listed here. This is not a full audit or a legal statement of compliance.</li>' +
    '<li>The levels Major, Medium and Minor are our advice on what to fix first. They are not part of WCAG.</li></ul>';
}

// The full section for one problem. stateLabel says which menu or popup must be
// open to see it, for example "Language popup open".
function renderProblem({ fix, finding, outcome, severity, levels, places, stateLabel }, index) {
  const { before, after } = outcome;
  const spoken = before && before.announcement && before.announcement !== after.announcement
    ? '<p><strong>A screen reader says now:</strong> ' + escapeHtml(before.announcement) + '<br><strong>After the change:</strong> ' + escapeHtml(after.announcement) + '</p>' : '';
  const newHtml = fix.attributes || fix.fixedHtml ? (after && after.html) || fix.fixedHtml || '' : '';
  return '<section class="problem"><h2>' + (index + 1) + '. ' + escapeHtml(fix.problem) + '</h2>' +
    '<p>' + renderSeverity(severity) + ' ' + countOf(places, 'issue') + (describeLevels(levels) ? ' (' + describeLevels(levels) + ')' : '') + ' · WCAG ' + escapeHtml(finding.ruleId + ' ' + finding.rule.name) + '</p>' +
    (stateLabel ? '<p><strong>Where:</strong> ' + escapeHtml(stateLabel) + '</p>' : '') +
    '<p><strong>Why it matters:</strong> ' + escapeHtml(fix.why) + '</p>' +
    renderPictures(outcome, fix.problem, finding.ruleId) +
    (places > 1 ? '<p class="muted">This problem is in ' + places + ' places on the page. One of them is shown here.</p>' : '') + spoken +
    renderCode('HTML now', shortenHtml(before ? before.html : finding.snippet)) +
    renderCode('HTML after the change', shortenHtml(newHtml)) +
    renderCode('CSS to add', fix.css) + // never shortened: it is meant to be copied
    renderCode('JavaScript to add', fix.script) +
    '<p><strong>Test result:</strong> ' + describeTest(outcome.status) + '</p>' +
    (fix.check ? '<p class="check"><strong>Please check:</strong> ' + escapeHtml(fix.check) + '</p>' : '') + '</section>';
}

// The last section: the entire page before and after, side by side.
function renderWholePage({ before, after }) {
  if (!before || !after) return '';
  const renderStrip = (picture, index, label) => {
    const strip = picture.strips[index];
    if (!strip) return '<div class="col-md-6"></div>'; // this version of the page is shorter
    const partName = picture.strips.length > 1 ? ', part ' + (index + 1) + ' of ' + picture.strips.length : '';
    return '<figure class="col-md-6"><figcaption>' + label + partName + '</figcaption><img class="img-fluid border" alt="The entire page ' +
      label.toLowerCase() + ' the changes' + partName + '" src="data:image/jpeg;base64,' + strip.toString('base64') + '"></figure>';
  };
  const rows = [];
  for (let index = 0; index < Math.max(before.strips.length, after.strips.length); index++) {
    rows.push('<div class="row">' + renderStrip(before, index, 'Before') + renderStrip(after, index, 'After') + '</div>');
  }
  return '<section class="whole-page"><h2>The entire page, before and after</h2>' +
    '<p>Red frames mark examples of the problems, green frames the same places after the change. ' +
    'Adverts are shown as grey boxes, and moving parts can differ.' +
    (before.isCut || after.isCut ? ' The page is very long, so only the first part is shown.' : '') + '</p>' + rows.join('') + '</section>';
}

// The pages after the manager summary: the table, all problems and the pictures.
function renderDeveloperPages(report, problems, wholePage) {
  return '<section class="all-issues"><h2>All issues at a glance</h2>' + renderLevelMeanings() + renderSummaryTable(problems) + renderScope(report, problems) + '</section>' +
    '<div class="problems">' + problems.map(renderProblem).join('\n') + '</div>' + renderWholePage(wholePage);
}

// Builds the report page. With managerOnly it has just the one-page summary.
function renderReportPage(report, results, wholePage, recheck, managerOnly = false) {
  const problems = prepareProblems(report, results);
  return renderPage(report, '<section class="manager' + (managerOnly ? ' alone' : '') + '">' + renderManagerSummary(problems, recheck, managerOnly) + '</section>' +
    (managerOnly ? '' : renderDeveloperPages(report, problems, wholePage)));
}

// Says whether parts that open after a click were checked, and which ones.
function describeOpenedParts(report) {
  const labels = (report.states || []).map(state => state.label).filter(Boolean);
  return labels.length === 0
    ? 'We checked the page as it looks when it opens. Parts that open after a click, such as closed sections and menus, were not checked.'
    : 'We checked the page as it looks when it opens, and these parts: ' + [...new Set(labels)].join(', ') + '. Other parts that open after a click were not checked.';
}

// Builds the one-page report for a page without confirmed problems.
// picture = JPEG of the top of the page, or null.
function renderNoProblemsPage(report, picture) {
  const nameOf = ({ label }) => escapeHtml(PLAIN_CHECK_NAMES[label] || label.replace(/ \([\d., ]+\)$/, ''));
  const done = report.checksRun.filter(check => check.status === 'done');
  const failed = report.checksRun.filter(check => check.status !== 'done');
  const undecided = report.undecidedCount ?? report.findings.filter(finding => finding.type === 'warning').length;
  return renderPage(report, '<section class="manager alone">' +
    '<div class="clean"><strong>No problems found</strong>We checked one page of your website in ' + countOf(done.length, 'area') + ' and found nothing that needs to be fixed.</div>' +
    (picture ? '<h2>The page we checked</h2><img class="page-top" alt="The top of the page we checked" src="data:image/jpeg;base64,' + picture.toString('base64') + '">' : '') +
    '<h2>What we checked</h2><ul class="checked">' + done.map(check => '<li>' + nameOf(check) + '</li>').join('') + '</ul>' +
    '<p class="muted">A tick means that we found no problem there. It is also shown when the page has no such part, for example no password field.</p>' +
    '<h2>Good to know</h2><ul>' +
    (failed.length ? '<li><strong>Not checked, because of a technical problem:</strong> ' + failed.map(nameOf).join(', ') + '.</li>' : '') +
    (undecided ? '<li>' + countOf(undecided, 'item') + ' could still need a check by a person, for example text on top of a picture.</li>' : '') +
    '<li>' + escapeHtml(describeOpenedParts(report)) + '</li>' +
    (report.notes || []).map(note => '<li>' + escapeHtml(note) + '</li>').join('') +
    '<li>The areas above are only a part of ' + escapeHtml(report.standard) + ' level ' + escapeHtml(report.targetLevel) + '. This is not a full audit or a legal statement of compliance.</li></ul>' +
    '<h2>Next steps</h2><ol><li>Check your other important pages, such as contact, login and payment.</li><li>Check this page again after larger changes.</li></ol>' +
    '<p class="contact"><strong>Contact:</strong> <span class="blank"></span></p></section>');
}

// The frame around every report: the styles, the title and the date.
function renderPage(report, content) {
  const siteName = new URL(report.finalUrl).host;
  const date = new Date(report.scannedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Accessibility report for ${escapeHtml(siteName)}</title>
<!-- Bootstrap CSS: grid and spacing -->
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css">
<style>
  /* Project colours (Material palette); the red is dark enough for white text */
  :root { --color-primary: #1A73E8; --color-good: #137333; --color-dark: #202124; --color-muted: #5F6368; --color-surface: #F1F3F4; --color-white: #FFFFFF; --color-line: #BDC1C6;
    --color-major: #C5221F; --color-major-light: #FCE8E6; --color-medium: #FBBC04; --color-medium-light: #FEF7E0; }
  body { background: var(--color-white); color: var(--color-dark); font-family: Arial, sans-serif; }
  h1 { font-size: 2rem; } h2 { font-size: 1.3rem; margin-top: 1.5rem; } h3 { font-size: 1rem; margin-top: 1rem; }
  .muted { color: var(--color-muted); }
  /* Level labels: red, yellow, white */
  .level { display: inline-block; min-width: 72px; text-align: center; padding: 2px 10px; border-radius: 4px; border: 1px solid var(--color-dark); font-weight: bold; font-size: .875rem; }
  .level.major { background: var(--color-major); border-color: var(--color-major); color: var(--color-white); }
  .level.medium { background: var(--color-medium); border-color: var(--color-medium); }
  .level.minor { background: var(--color-white); }
  /* Number boxes */
  .counts { display: flex; gap: 12px; margin: 1.25rem 0; }
  .count { flex: 1; padding: 12px 16px; border-radius: 6px; border: 1px solid var(--color-dark); }
  .count strong { display: block; font-size: 2.2rem; line-height: 1.1; }
  .count.all { background: var(--color-dark); color: var(--color-white); }
  .count.major { background: var(--color-major); border-color: var(--color-major); color: var(--color-white); }
  .count.medium { background: var(--color-medium); border-color: var(--color-medium); }
  .meanings { list-style: none; padding: 0; } .meanings li { margin-bottom: 6px; } .meanings .level { margin-right: 6px; }
  /* Summary table: each row has the light colour of its level */
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; vertical-align: top; padding: 8px 10px; border-bottom: 1px solid var(--color-line); }
  thead th { border-bottom: 2px solid var(--color-dark); }
  tr.major td { background: var(--color-major-light); } tr.medium td { background: var(--color-medium-light); }
  .problem, .whole-page { border-top: 2px solid var(--color-dark); margin-top: 2rem; }
  pre { background: var(--color-surface); padding: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
  /* Two parts side by side on the manager page */
  .two { display: flex; gap: 28px; } .two > * { flex: 1; min-width: 0; }
  .example figure { width: auto; padding: 0; margin: 0; } .example img { width: 100%; }
  /* Cards with a photo; the line on the left has the colour of the level */
  .cards { list-style: none; padding: 0; margin: 0; counter-reset: card; }
  .card-row { display: flex; align-items: center; gap: 14px; padding: 4px 0 4px 10px; margin-bottom: 6px; border-left: 5px solid var(--color-dark); counter-increment: card; break-inside: avoid; }
  .card-row.major { border-color: var(--color-major); } .card-row.medium { border-color: var(--color-medium); }
  .card-row .photo { flex: 0 0 160px; width: 160px; height: 60px; object-fit: cover; border: 1px solid var(--color-line); border-radius: 4px; }
  .card-row .empty { display: flex; flex-direction: column; align-items: center; justify-content: center; background: var(--color-surface); color: var(--color-muted); font-size: 11px; }
  .card-row .text { flex: 1; } .card-row .text > strong { font-size: 1.1em; } .card-row .text > strong::before { content: counter(card) ". "; }
  .card-row .places { flex: 0 0 60px; text-align: center; } .card-row .places strong { display: block; font-size: 1.9em; line-height: 1; }
  /* "No problems found" report: green box, picture of the page and list with ticks */
  .clean { background: var(--color-good); color: var(--color-white); border-radius: 6px; padding: 14px 18px; margin: 1rem 0; } .clean strong { display: block; font-size: 1.9em; line-height: 1.3; }
  .page-top { width: 62%; border: 1px solid var(--color-line); border-radius: 4px; }
  .checked { list-style: none; padding: 0; columns: 2; } .checked li { margin-bottom: 4px; break-inside: avoid; } .checked li::before { content: "✓"; color: var(--color-good); font-weight: bold; margin-right: 8px; }
  /* Bar chart: one colour, because the names and numbers already say everything */
  .chart { list-style: none; padding: 0; margin: 0; } .chart li { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
  .chart .kind { flex: 0 0 48%; } .chart .track { flex: 1; } .chart .bar { display: block; height: 12px; min-width: 3px; border-radius: 0 4px 4px 0; background: var(--color-primary); }
  .chart strong { flex: 0 0 1.6em; }
  /* Empty line on the manager page, to write or type the contact on */
  .contact { margin-top: 1rem; } .contact .blank { display: inline-block; width: 60%; border-bottom: 1px solid var(--color-dark); }
  .check { border: 1px solid var(--color-line); padding: 10px 12px; }
  @media (max-width: 600px) { .two { display: block; } .counts { flex-wrap: wrap; } .count { flex: 1 0 40%; } th, td { padding: 6px 4px; font-size: .875rem; } }
  /* On paper (the PDF): full width, and nothing important cut in two */
  @media print {
    body { font-size: 14px; }
    .container { max-width: none; padding: 0; }
    .row { display: flex; flex-wrap: nowrap; }
    .row figure { width: 50%; }
    .counts { flex-wrap: nowrap; } .count { flex: 1; }
    figure, pre, .check, tr, .count, .row { break-inside: avoid; }
    .all-issues, .problems, .whole-page { break-before: page; }
    .whole-page img { width: 95%; } /* leaves room for the text above the first picture */
    .problem img { max-width: 95%; } /* a picture of the whole screen would stick out on the right */
    /* The manager summary must fit on one page */
    h1 { font-size: 1.6rem; margin-bottom: .25rem; } main.container { padding-top: 0 !important; }
    .manager { font-size: 13px; line-height: 1.3; zoom: .94; } .manager .wide { width: 67%; }
    .example img { height: 100px; object-fit: cover; }
    .example.tall img { height: auto; }
    .manager h2 { font-size: 1.1rem; margin: .8rem 0 .3rem; } .manager th, .manager td { padding: 4px 8px; }
    .manager p, .manager ul, .manager ol { margin-bottom: .3rem; } .manager .counts { margin: .7rem 0; }
    /* Sent alone it has an extra note, so it needs a little more room */
    main:has(.alone) p { margin-bottom: .3rem; } main:has(.alone) { padding-bottom: 0 !important; } .manager.alone { line-height: 1.3; } .manager.alone h2 { margin-top: .55rem; }
    .manager.alone th, .manager.alone td { padding: 3px 8px; } .manager.alone .contact { margin: .6rem 0 0; }
    .manager .count { padding: 6px 14px; } .manager .count strong { font-size: 1.8rem; }
    .problems .problem:first-child, .whole-page { border-top: 0; margin-top: 0; }
    h2, h3, figcaption { break-after: avoid; }
  }
</style>
</head>
<body>
<main class="container py-4">
<h1>Accessibility report</h1>
<p><strong>${escapeHtml(siteName)}</strong> · Page: ${escapeHtml(report.finalUrl)} · Date: ${escapeHtml(date)}</p>
${content}
</main>
</body>
</html>`;
}

module.exports = { renderReportPage, renderNoProblemsPage, getSeverity, EFFORTS, PEOPLE };
