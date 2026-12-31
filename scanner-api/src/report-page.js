// =====================================================================
// report-page.js
// ---------------------------------------------------------------------
// Builds the report that is sent to the client, as one HTML page. It is
// used for both fix-report.html and fix-report.pdf (see fix-report.js):
//   1. a summary: how many problems, by level, and a table of all of them
//   2. one section per problem, with pictures and the code to change
//   3. the entire page before and after the changes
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
  '2.4.7': 'major', // keyboard users cannot see where they are
  '3.3.8': 'major', // pasting a password is blocked
  '4.1.2': 'major', // screen readers cannot say what a control is
  '1.3.5': 'minor'  // autocomplete is missing
};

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

// The pictures of one problem. One is enough when the change is not visible.
function renderPictures({ before, after }, title) {
  if (!before || !before.picture) return '';
  if (!after.picture || before.picture.plain.equals(after.picture.plain)) {
    return '<div class="row">' + renderPicture(before.picture, 'Now', title) + '</div>' +
      '<p class="muted">It looks the same after the change. The difference is for people who use a screen reader.</p>';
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

// The table with all problems, most serious first.
function renderSummaryTable(problems) {
  const rows = problems.map(({ fix, finding, severity, levels, places }, index) =>
    '<tr class="' + severity + '"><td>' + (index + 1) + '</td><td>' + renderSeverity(severity) + '</td><td>' + escapeHtml(fix.problem) +
    '</td><td>' + places + (describeLevels(levels) ? '<br><small>' + describeLevels(levels) + '</small>' : '') + '</td><td>' + escapeHtml(finding.ruleId + ' ' + finding.rule.name) + '</td></tr>');
  return '<table><thead><tr><th scope="col">No.</th><th scope="col">Level</th><th scope="col">Problem</th><th scope="col">Issues</th>' +
    '<th scope="col">WCAG rule</th></tr></thead><tbody>' + rows.join('') + '</tbody></table>';
}

// What the report covers and what it does not, so nobody expects too much.
function renderScope(report, problems) {
  // Items the scanner could not decide and that are not in this report as a problem.
  const reportedIds = new Set(problems.flatMap(({ fix }) => [fix.id, ...(fix.sameAs || [])]));
  const undecided = report.findings.filter(finding => finding.type === 'warning' && !reportedIds.has(finding.id)).length;
  return '<h2>About this report</h2><ul>' +
    '<li>It covers one page, as it was on the date above, checked against ' + escapeHtml(report.standard) + ' level ' + escapeHtml(report.targetLevel) + '.</li>' +
    '<li>The changes were tried on a temporary copy. Your website was not changed.</li>' +
    (undecided ? '<li>' + countOf(undecided, 'more item') + ' could not be decided automatically, for example text on top of a picture. ' +
      'They are not counted above and need a check by a person.</li>' : '') +
    '<li>Automatic checks find only part of all accessibility problems. This is not a full audit or a legal statement of compliance.</li>' +
    '<li>The levels Major, Medium and Minor are our advice on what to fix first. They are not part of WCAG.</li></ul>';
}

// The full section for one problem.
function renderProblem({ fix, finding, outcome, severity, levels, places }, index) {
  const { before, after } = outcome;
  const spoken = before && before.announcement && before.announcement !== after.announcement
    ? '<p><strong>A screen reader says now:</strong> ' + escapeHtml(before.announcement) + '<br><strong>After the change:</strong> ' + escapeHtml(after.announcement) + '</p>' : '';
  const newHtml = fix.attributes || fix.fixedHtml ? (after && after.html) || fix.fixedHtml || '' : '';
  return '<section class="problem"><h2>' + (index + 1) + '. ' + escapeHtml(fix.problem) + '</h2>' +
    '<p>' + renderSeverity(severity) + ' ' + countOf(places, 'issue') + (describeLevels(levels) ? ' (' + describeLevels(levels) + ')' : '') + ' · WCAG ' + escapeHtml(finding.ruleId + ' ' + finding.rule.name) + '</p>' +
    '<p><strong>Why it matters:</strong> ' + escapeHtml(fix.why) + '</p>' +
    renderPictures(outcome, fix.problem) +
    (places > 1 ? '<p class="muted">This problem is in ' + places + ' places on the page. One of them is shown here.</p>' : '') + spoken +
    renderCode('HTML now', shortenHtml(before ? before.html : finding.snippet)) +
    renderCode('HTML after the change', shortenHtml(newHtml)) +
    renderCode('CSS to add', fix.css) + // never shortened: it is meant to be copied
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
    'Moving parts, such as slides and adverts, can differ between the pictures.' +
    (before.isCut || after.isCut ? ' The page is very long, so only the first part is shown.' : '') + '</p>' + rows.join('') + '</section>';
}

// Builds the complete report page.
function renderReportPage(report, results, wholePage) {
  const problems = prepareProblems(report, results);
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
  :root { --color-dark: #202124; --color-muted: #5F6368; --color-surface: #F1F3F4; --color-white: #FFFFFF; --color-line: #BDC1C6;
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
  .check { border: 1px solid var(--color-line); padding: 10px 12px; }
  @media (max-width: 600px) { .counts { flex-wrap: wrap; } .count { flex: 1 0 40%; } th, td { padding: 6px 4px; font-size: .875rem; } }
  /* On paper (the PDF): full width, and nothing important cut in two */
  @media print {
    body { font-size: 14px; }
    .container { max-width: none; padding: 0; }
    .row { display: flex; flex-wrap: nowrap; }
    .row figure { width: 50%; }
    .counts { flex-wrap: nowrap; } .count { flex: 1; }
    figure, pre, .check, tr, .count, .row { break-inside: avoid; }
    .problems, .whole-page { break-before: page; }
    .problems .problem:first-child, .whole-page { border-top: 0; margin-top: 0; }
    h2, h3, figcaption { break-after: avoid; }
  }
</style>
</head>
<body>
<main class="container py-4">
<h1>Accessibility report</h1>
<p><strong>${escapeHtml(siteName)}</strong><br>Page: ${escapeHtml(report.finalUrl)}<br>Date: ${escapeHtml(date)}</p>
<p>This report lists places on the page that people with disabilities may not be able to read or use, and the change that solves each one.</p>
${renderCounts(problems)}
${renderLevelMeanings()}
<h2>All issues at a glance</h2>
${renderSummaryTable(problems)}
${renderScope(report, problems)}
<div class="problems">
${problems.map(renderProblem).join('\n')}
</div>
${renderWholePage(wholePage)}
</main>
</body>
</html>`;
}

module.exports = { renderReportPage, getSeverity };
