// =====================================================================
// scan-report.model.ts
// ---------------------------------------------------------------------
// TypeScript "shapes" of the data the scanner API sends back.
// They match the JSON built in scanner-api/src/scanner.js, so the
// editor can warn us if we use a field that does not exist.
// =====================================================================

// "error" = a definite failure; "warning" = a person must confirm it.
export type FindingType = 'error' | 'warning';

// The three WCAG conformance levels (plus "?" for an unknown rule).
export type WcagLevel = 'A' | 'AA' | 'AAA' | '?';

// Facts about one WCAG rule, copied from WCAG22-Rules.json.
export interface RuleSummary {
  id: string;                 // e.g. "1.4.3"
  name: string;               // e.g. "Contrast (Minimum)"
  level: WcagLevel;           // A, AA or AAA
  principle?: string;         // Perceivable, Operable, Understandable, Robust
  description: string;        // plain-language explanation of the rule
  automation: string;         // how well a program can test it
  understandingUrl?: string;  // link to the official W3C explanation
}

// One problem found on the page.
export interface Finding {
  id: number;                 // running number, unique within one report
  ruleId: string;             // the main rule that is broken
  relatedRuleIds: string[];   // other rules the same problem touches
  type: FindingType;          // error or warning
  message: string;            // what is wrong and how to fix it
  selector: string | null;    // CSS selector to find the element
  snippet: string | null;     // short piece of the element's HTML
  rule: RuleSummary;          // details of the main rule
}

// Counts shown in the summary cards.
export interface ScanSummary {
  total: number;
  errors: number;
  warnings: number;
  byLevel: { A: number; AA: number; AAA: number };
  rulesAffected: number;
}

// Did each check run to the end, or crash?
export interface CheckRun {
  label: string;              // e.g. "Text colour contrast (1.4.3)"
  status: 'done' | 'failed';
  error?: string;             // only when status is "failed"
}

// A login saved with "npm run login" in scanner-api. The API sends only
// these facts, never the cookie values themselves.
export interface SavedSession {
  name: string;                         // e.g. "myapp", used to pick it
  loginUrl: string;                     // the login page it was made on
  savedAt: string;                      // ISO date and time
  domains: string[];                    // sites it holds cookies for
  cookieCount: number;
  firstCookieExpiresAt: string | null;  // when the first cookie runs out, if known
}

// What the form asks for: a page, optionally a saved login, and
// optionally "follow the links and scan the whole site" (a crawl).
export interface ScanRequest {
  url: string;
  session?: string;                     // name of a SavedSession; leave out for public pages
  crawl?: CrawlSettings;                // set = scan the whole site from this page
}

// How far a crawl may go (the API refuses values above its limits).
export interface CrawlSettings {
  maxPages: number;                     // most pages to scan (1 to 500)
  maxDepth: number;                     // most clicks away from the start page (0 to 10)
}

// One page of a crawl.
export interface CrawlPage {
  url: string;
  depth: number;                        // clicks away from the start page
  foundOn: string | null;               // the page that linked to it
  status: 'scanning' | 'scanned' | 'failed' | 'skipped';
  scanNumber?: number;                  // its saved scan (only when scanned)
  finalUrl?: string;
  httpStatus?: number | null;
  title?: string;
  errors?: number;
  warnings?: number;
  error?: string;                       // why it failed or was skipped
}

// A rule counted over all pages of a crawl.
export interface CrawlRuleCount {
  ruleId: string;
  name: string;
  level: WcagLevel;
  findings: number;                     // problems in total
  pages: number;                        // pages that have at least one
}

// A whole-site scan, as the API sends it while it runs and when it is done.
export interface CrawlSummary {
  crawlId: string;
  startUrl: string;
  session: string | null;
  startedAt: string;
  finishedAt: string | null;
  status: 'running' | 'done' | 'stopped' | 'failed';
  stopReason: string | null;
  settings: CrawlSettings & { concurrency: number; exclude: string[] };
  totals: { pagesScanned: number; pagesFailed: number; errors: number; warnings: number };
  skippedLinks: { excluded: number; offSite: number; file: number; notWebPage: number; loginPage: number; notScanned: number; invalid: number };
  excludedExamples: string[];
  topRules: CrawlRuleCount[];
  pages: CrawlPage[];
}

// A user flow file in scanner-api/flows/ (short facts for the list).
export interface FlowInfo {
  name: string;
  description?: string;
  startUrl?: string;
  session?: string | null;
  steps?: number;
  scans?: number;
  error?: string;                       // set when the flow file is broken
}

// One step of a flow run.
export interface FlowRunStep {
  step: number;                         // 1, 2, 3…
  action: string;                       // click, scan, expectFocusIn…
  label: string | null;                 // for scan steps
  selector: string | null;
  detail: string | null;                // e.g. "key Escape", a page address, "500 ms"
  status: 'waiting' | 'running' | 'done' | 'failed' | 'skipped';
  error?: string;
  scanNumber?: number;                  // for scan steps
  errors?: number;
  warnings?: number;
  passed?: boolean;                     // for expect steps
}

// The result of an expect step (keyboard or behaviour check).
export interface FlowCheck {
  step: number;
  action: string;
  selector: string;
  ruleId: string | null;
  message: string;
  passed: boolean;
}

// The result of running a flow.
export interface FlowRun {
  flowRunId: string;
  flowName: string;
  description: string;
  startUrl: string;
  session: string | null;
  startedAt: string;
  finishedAt: string | null;
  status: 'running' | 'done' | 'failed';
  error: string | null;
  failureScreenshot: string | null;     // file on the API's computer
  steps: FlowRunStep[];
  checks: FlowCheck[];
  totals: { scans: number; errors: number; warnings: number; checksFailed: number };
}

// The full report for one scanned page.
export interface ScanReport {
  scanNumber: number | null;  // unique number of this saved scan; null if saving failed
  siteName: string | null;    // the application, e.g. "www.bbc.com"
  pageName: string | null;    // the page within it, e.g. "home"
  requestedUrl: string;       // the URL the user typed (cleaned up)
  finalUrl: string;           // the URL after redirects
  httpStatus: number | null;  // e.g. 200, or 404 if the page is missing
  pageTitle: string;
  scannedAt: string;          // ISO date and time
  durationMs: number;         // how long the scan took
  standard: string;           // "WCAG 2.2"
  targetLevel: string;        // "AA"
  session: { name: string; savedAt: string } | null;  // saved login used, or null for a public page
  flow?: { name: string; flowRunId: string; step: number; label: string; scope: string | null };  // set for user-flow scans
  summary: ScanSummary;
  checksRun: CheckRun[];
  notes: string[];            // limits hit during the scan, if any
  findings: Finding[];
}

// All findings for one rule, grouped together for the results list.
export interface RuleGroup {
  rule: RuleSummary;
  findings: Finding[];
  errorCount: number;
  warningCount: number;
}
