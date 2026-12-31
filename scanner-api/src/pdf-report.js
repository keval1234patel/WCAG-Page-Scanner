// =====================================================================
// pdf-report.js
// ---------------------------------------------------------------------
// Turns a scan report (the JSON from scanner.js) into a PDF file.
//   1. buildReportHtml() lays the report out as a printable HTML page.
//   2. createPdfFromReport() opens that page in the shared headless
//      Chrome and asks Chrome to "print" it to PDF.
// Chrome is already used for scanning, so no extra PDF library is needed.
// =====================================================================
const { getBrowser } = require('./scanner');

// -------------------------------------------------------------------
// Settings
// -------------------------------------------------------------------

// Paper size and margins of the PDF (A4 is the usual size in the UK/EU).
const PAPER_FORMAT = 'A4';
const PAGE_MARGINS = { top: '18mm', bottom: '18mm', left: '14mm', right: '14mm' };

// Longest snippet printed per finding (characters), so one huge element
// cannot fill several pages.
const MAX_PDF_SNIPPET_LENGTH = 400;

// Number of milliseconds in one second, to print the scan time.
const MILLISECONDS_PER_SECOND = 1000;

// Colours used in the PDF, from the app's Material Design palette.
// The "text" shades are the darker ones that meet 4.5:1 contrast.
const COLOURS = {
  primary: '#1A73E8',
  primaryText: '#1967D2',
  primaryLight: '#E8F0FE',
  danger: '#EA4335',
  dangerText: '#B3261E',
  dangerLight: '#FCE8E6',
  warning: '#FBBC04',
  warningText: '#7A4F00',
  warningLight: '#FEF7E0',
  dark: '#202124',
  muted: '#5F6368',
  surface: '#F8F9FA'
};

// -------------------------------------------------------------------
// Small helpers
// -------------------------------------------------------------------

// Makes text safe to put inside HTML. VERY important here: snippets are
// pieces of HTML from the scanned page, and without this they would be
// drawn (or run) as real HTML instead of being shown as text.
function escapeHtml(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Shortens long text and adds "…" at the end.
function truncate(text, maxLength) {
  const value = String(text || '');
  return value.length > maxLength ? value.slice(0, maxLength) + '…' : value;
}

// Compares rule ids as numbers, so "1.4.3" comes before "1.4.10".
function compareRuleIds(first, second) {
  const firstParts = first.split('.').map(Number);
  const secondParts = second.split('.').map(Number);
  for (let index = 0; index < Math.max(firstParts.length, secondParts.length); index++) {
    const difference = (firstParts[index] || 0) - (secondParts[index] || 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

// Puts findings of the same rule together, in WCAG order
// (the same grouping the web UI shows).
function groupFindingsByRule(findings) {
  const groupsById = new Map();
  for (const finding of findings) {
    if (!groupsById.has(finding.ruleId)) {
      groupsById.set(finding.ruleId, { rule: finding.rule || { id: finding.ruleId, name: '', level: '?' }, findings: [], errors: 0, warnings: 0 });
    }
    const group = groupsById.get(finding.ruleId);
    group.findings.push(finding);
    if (finding.type === 'error') group.errors++;
    else group.warnings++;
  }
  return Array.from(groupsById.values()).sort((a, b) => compareRuleIds(a.rule.id, b.rule.id));
}

// Checks that the body really looks like a report from our scanner,
// so a broken request gives a clear message instead of a broken PDF.
function isValidReport(report) {
  return Boolean(report) &&
    typeof report === 'object' &&
    Array.isArray(report.findings) &&
    report.summary && typeof report.summary === 'object';
}

// Makes a safe file name such as "wcag-report-www.gov.uk-2026-12-31.pdf".
function buildPdfFileName(report) {
  let host = 'page';
  try {
    host = new URL(report.finalUrl || report.requestedUrl).hostname;
  } catch (error) {
    // Unusual or missing URL: keep the generic name.
  }
  const date = String(report.scannedAt || new Date().toISOString()).slice(0, 10);
  return ('wcag-report-' + host + '-' + date + '.pdf').replace(/[^a-z0-9.\-]/gi, '_');
}

// -------------------------------------------------------------------
// HTML layout of the report
// -------------------------------------------------------------------

// Builds the HTML for one finding (one problem).
function buildFindingHtml(finding) {
  const isError = finding.type === 'error';
  const related = (finding.relatedRuleIds || []).length > 0
    ? '<span class="muted"> (also ' + escapeHtml(finding.relatedRuleIds.join(', ')) + ')</span>'
    : '';
  const selector = finding.selector
    ? '<div class="selector"><span class="label">Where:</span> <code>' + escapeHtml(finding.selector) + '</code></div>'
    : '';
  const snippet = finding.snippet
    ? '<pre class="snippet">' + escapeHtml(truncate(finding.snippet, MAX_PDF_SNIPPET_LENGTH)) + '</pre>'
    : '';

  return '<div class="finding ' + (isError ? 'finding-error' : 'finding-warning') + '">' +
    '<p class="finding-message"><span class="badge ' + (isError ? 'badge-error' : 'badge-warning') + '">' +
    (isError ? 'Error' : 'Review') + '</span> ' + escapeHtml(finding.message) + related + '</p>' +
    selector + snippet +
    '</div>';
}

// Builds the HTML for one rule and all of its findings.
function buildRuleGroupHtml(group) {
  const { rule } = group;
  const counts = [];
  if (group.errors > 0) counts.push('<span class="badge badge-error">' + group.errors + (group.errors === 1 ? ' error' : ' errors') + '</span>');
  if (group.warnings > 0) counts.push('<span class="badge badge-warning">' + group.warnings + ' to review</span>');
  const understandingLink = rule.understandingUrl
    ? ' <a href="' + escapeHtml(rule.understandingUrl) + '">Understanding ' + escapeHtml(rule.id) + '</a>'
    : '';

  return '<section class="rule-group">' +
    '<h3><span class="rule-id">' + escapeHtml(rule.id) + '</span> ' + escapeHtml(rule.name) +
    ' <span class="badge badge-level">Level ' + escapeHtml(rule.level) + '</span>' +
    '<span class="counts">' + counts.join(' ') + '</span></h3>' +
    (rule.description ? '<p class="rule-description">' + escapeHtml(rule.description) + understandingLink + '</p>' : '') +
    group.findings.map(buildFindingHtml).join('') +
    '</section>';
}

// Builds the whole printable page for a report.
function buildReportHtml(report) {
  const summary = report.summary;
  const groups = groupFindingsByRule(report.findings);
  const scannedAt = new Date(report.scannedAt);
  const scannedAtText = Number.isNaN(scannedAt.getTime()) ? '' : scannedAt.toLocaleString('en-GB');
  const durationText = (Number(report.durationMs || 0) / MILLISECONDS_PER_SECOND).toFixed(1) + 's';

  // Checks that crashed and limits that were hit, so the reader knows
  // the report may be incomplete.
  const failedChecks = (report.checksRun || []).filter(check => check.status === 'failed');
  const warningsHtml =
    failedChecks.map(check => '<p class="alert">The check “' + escapeHtml(check.label) + '” could not finish: ' + escapeHtml(check.error) + '</p>').join('') +
    (report.notes || []).map(note => '<p class="note">Note: ' + escapeHtml(note) + '</p>').join('') +
    (report.httpStatus >= 400 ? '<p class="alert">The site answered with HTTP ' + escapeHtml(report.httpStatus) + ', so this report is about its error page.</p>' : '');

  // The list of checks that ran, so the reader knows what was covered.
  const checksHtml = (report.checksRun || []).map(check =>
    '<li>' + escapeHtml(check.label) + (check.status === 'failed' ? ' — <strong>failed</strong>' : '') + '</li>'
  ).join('');

  const findingsHtml = groups.length > 0
    ? groups.map(buildRuleGroupHtml).join('')
    : '<p class="empty">No problems were found by the automated checks. Manual testing is still needed.</p>';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>WCAG 2.2 report – ${escapeHtml(report.pageTitle || report.finalUrl)}</title>
<style>
  /* Base text: system fonts, so the PDF needs nothing from the internet. */
  body { font-family: "Segoe UI", Roboto, Arial, sans-serif; color: ${COLOURS.dark}; font-size: 10.5pt; line-height: 1.45; margin: 0; }
  a { color: ${COLOURS.primaryText}; }
  h1 { font-size: 20pt; margin: 0 0 2mm; color: ${COLOURS.primary}; }
  h2 { font-size: 14pt; margin: 8mm 0 3mm; border-bottom: 2px solid ${COLOURS.primaryLight}; padding-bottom: 1mm; }
  h3 { font-size: 11.5pt; margin: 0 0 2mm; display: flex; align-items: center; gap: 2mm; flex-wrap: wrap; }
  code, pre { font-family: Consolas, "Courier New", monospace; }
  .muted { color: ${COLOURS.muted}; }

  /* Report header: which page, when, what standard. */
  .page-meta { color: ${COLOURS.muted}; margin: 0 0 1mm; word-break: break-all; }

  /* Four headline numbers side by side. */
  .stats { display: flex; gap: 3mm; margin: 5mm 0 3mm; }
  .stat { flex: 1; background: ${COLOURS.surface}; border-radius: 3mm; padding: 3mm 4mm; }
  .stat-value { display: block; font-size: 20pt; font-weight: 700; line-height: 1.1; }
  .stat-label { color: ${COLOURS.muted}; font-size: 9pt; }
  .stat-error { background: ${COLOURS.dangerLight}; } .stat-error .stat-value { color: ${COLOURS.dangerText}; }
  .stat-warning { background: ${COLOURS.warningLight}; } .stat-warning .stat-value { color: ${COLOURS.warningText}; }

  /* Information and warning boxes. */
  .reminder { border-left: 1.2mm solid ${COLOURS.primary}; background: ${COLOURS.primaryLight}; padding: 2mm 3mm; margin: 3mm 0; }
  .alert { border-left: 1.2mm solid ${COLOURS.danger}; background: ${COLOURS.dangerLight}; padding: 2mm 3mm; margin: 2mm 0; }
  .note { color: ${COLOURS.muted}; margin: 1mm 0; }
  .checks { columns: 2; margin: 0; padding-left: 5mm; color: ${COLOURS.muted}; font-size: 9.5pt; }

  /* One block per rule. */
  .rule-group { margin: 0 0 6mm; }
  .rule-id { color: ${COLOURS.primaryText}; font-family: Consolas, monospace; }
  .counts { margin-left: auto; display: inline-flex; gap: 1.5mm; }
  .rule-description { color: ${COLOURS.muted}; margin: 0 0 2mm; font-size: 9.5pt; }

  /* Badges: light background + dark text, readable in colour and in grey print. */
  .badge { display: inline-block; font-size: 8.5pt; font-weight: 600; padding: 0.3mm 2mm; border-radius: 1.5mm; }
  .badge-error { background: ${COLOURS.dangerLight}; color: ${COLOURS.dangerText}; }
  .badge-warning { background: ${COLOURS.warningLight}; color: ${COLOURS.warningText}; }
  .badge-level { background: ${COLOURS.primaryLight}; color: ${COLOURS.primaryText}; }

  /* One problem. "break-inside: avoid" keeps it on a single page. */
  .finding { border-left: 1mm solid ${COLOURS.muted}; padding: 1.5mm 0 1.5mm 3mm; margin: 0 0 2mm; break-inside: avoid; }
  .finding-error { border-left-color: ${COLOURS.danger}; }
  .finding-warning { border-left-color: ${COLOURS.warning}; }
  .finding-message { margin: 0 0 1mm; }
  .selector { font-size: 9pt; margin: 0 0 1mm; word-break: break-all; }
  .selector .label { color: ${COLOURS.muted}; }
  .selector code { background: ${COLOURS.surface}; padding: 0.2mm 1mm; border-radius: 1mm; }
  .snippet { background: ${COLOURS.surface}; border: 1px solid #DADCE0; border-radius: 1.5mm; padding: 2mm; margin: 0;
             font-size: 8pt; white-space: pre-wrap; word-break: break-all; }
  .empty { background: ${COLOURS.surface}; padding: 4mm; border-radius: 2mm; }

  /* Keep a rule heading together with its first finding. */
  h2, h3 { break-after: avoid; }
</style>
</head>
<body>
  <h1>WCAG 2.2 accessibility report</h1>
  <p class="page-meta"><strong>${escapeHtml(report.pageTitle || 'Untitled page')}</strong></p>
  ${report.scanNumber ? '<p class="page-meta">Scan ' + escapeHtml(report.scanNumber) + ' · ' + escapeHtml(report.siteName) + '</p>' : ''}
  <p class="page-meta"><a href="${escapeHtml(report.finalUrl)}">${escapeHtml(report.finalUrl)}</a></p>
  <p class="page-meta">Scanned ${escapeHtml(scannedAtText)} · ${escapeHtml(report.standard || 'WCAG 2.2')} level ${escapeHtml(report.targetLevel || 'AA')} · scan took ${escapeHtml(durationText)}</p>

  <div class="stats">
    <div class="stat stat-error"><span class="stat-value">${Number(summary.errors) || 0}</span><span class="stat-label">Errors</span></div>
    <div class="stat stat-warning"><span class="stat-value">${Number(summary.warnings) || 0}</span><span class="stat-label">To review</span></div>
    <div class="stat"><span class="stat-value">${Number(summary.rulesAffected) || 0}</span><span class="stat-label">Rules affected</span></div>
    <div class="stat"><span class="stat-value">${Number(summary.byLevel && summary.byLevel.A) || 0} / ${Number(summary.byLevel && summary.byLevel.AA) || 0}</span><span class="stat-label">Level A / AA problems</span></div>
  </div>

  ${warningsHtml}

  <p class="reminder"><strong>Errors</strong> are definite failures. <strong>To review</strong> items need a person to confirm them.
  An automated scan finds only part of WCAG problems: captions, keyboard traps, clear error messages and more still need manual testing.</p>

  <h2>Checks that were run</h2>
  <ul class="checks">${checksHtml}</ul>

  <h2>Problems found</h2>
  ${findingsHtml}
</body>
</html>`;
}

// -------------------------------------------------------------------
// PDF creation
// -------------------------------------------------------------------

// Renders the report as a PDF and returns its bytes (a Uint8Array).
async function createPdfFromReport(report) {
  return printHtmlToPdf(buildReportHtml(report), 'WCAG 2.2 report · ' + truncate(report.finalUrl, 90));
}

// Prints any HTML page to an A4 PDF, with headerText at the top of each page.
// Also used by fix-report.js. Returns the bytes (a Uint8Array).
async function printHtmlToPdf(html, headerText) {
  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    // Our report page needs no JavaScript. Turning it off means nothing
    // inside the report (e.g. a strange snippet) could ever run.
    await page.setJavaScriptEnabled(false);
    await page.setContent(html, { waitUntil: 'load' });

    // Small header and footer on every page, with page numbers.
    // Chrome fills in the "pageNumber" / "totalPages" classes itself.
    const headerFooterStyle = 'font-family: Arial, sans-serif; font-size: 8px; color: #5F6368; width: 100%; padding: 0 14mm;';
    return await page.pdf({
      format: PAPER_FORMAT,
      margin: PAGE_MARGINS,
      printBackground: true, // keep the coloured badges and boxes
      displayHeaderFooter: true,
      headerTemplate: '<div style="' + headerFooterStyle + '">' + escapeHtml(headerText) + '</div>',
      footerTemplate: '<div style="' + headerFooterStyle + ' text-align: right;">Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>'
    });
  } finally {
    // Always close the tab, even if making the PDF failed.
    await page.close().catch(() => {});
  }
}

module.exports = { createPdfFromReport, printHtmlToPdf, buildReportHtml, buildPdfFileName, isValidReport };
