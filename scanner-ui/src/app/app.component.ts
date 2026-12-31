// =====================================================================
// app.component.ts — the root component (the whole page).
// ---------------------------------------------------------------------
// It holds the state of the page (is a scan running? what is the latest
// report? did something fail?) and passes it down to the smaller
// components: the form, the summary and the findings list.
// =====================================================================
import { Component, OnDestroy, OnInit } from '@angular/core';
import { Subscription, switchMap, takeWhile, timer } from 'rxjs';
import { ScanFormComponent } from './components/scan-form/scan-form.component';
import { ScanSummaryComponent } from './components/scan-summary/scan-summary.component';
import { FindingsListComponent } from './components/findings-list/findings-list.component';
import { CrawlResultsComponent } from './components/crawl-results/crawl-results.component';
import { FlowListComponent } from './components/flow-list/flow-list.component';
import { FlowResultsComponent } from './components/flow-results/flow-results.component';
import { ScannerApiService } from './services/scanner-api.service';
import { CrawlSummary, FlowInfo, FlowRun, SavedSession, ScanReport, ScanRequest } from './models/scan-report.model';

// How often a running crawl is asked for its progress (milliseconds).
const CRAWL_POLL_INTERVAL_MS = 2000;

// @Component tells Angular this class is a UI component
@Component({
  selector: 'app-root',          // matches <app-root> in index.html
  standalone: true,              // modern Angular — no NgModule needed
  imports: [ScanFormComponent, ScanSummaryComponent, FindingsListComponent, CrawlResultsComponent, FlowListComponent, FlowResultsComponent],
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.scss']
})
export class AppComponent implements OnInit, OnDestroy {

  // True while waiting for the API, to show the spinner and lock the form.
  isScanning = false;

  // The latest report, or null before the first scan.
  report: ScanReport | null = null;

  // A message to show when the scan or export failed, or '' when all is well.
  errorMessage = '';

  // The bold first words of the error box, saying which action failed.
  errorTitle = '';

  // A short status line for screen readers ("Scan finished: 12 problems").
  statusMessage = '';

  // True while the PDF is being created on the server.
  isExporting = false;

  // Logins saved with "npm run login", offered in the form.
  sessions: SavedSession[] = [];

  // The latest whole-site scan, or null when the last scan was one page.
  crawl: CrawlSummary | null = null;

  // True while the Stop request for the crawl is on its way.
  isStoppingCrawl = false;

  // True while one page's report from the crawl is being loaded.
  isLoadingPage = false;

  // The user flows in scanner-api/flows/, offered in the "User flows" card.
  flows: FlowInfo[] = [];

  // The latest flow result, or null when the last action was a scan or crawl.
  flowRun: FlowRun | null = null;

  // Name of the flow running now, or null.
  runningFlowName: string | null = null;

  // The running progress checks, so they can be ended (new scan, page closed).
  private crawlPolling: Subscription | null = null;

  // Ready-made example pages served by the scanner API (filled in the
  // constructor, because they need the service to build their URLs).
  readonly samples: { label: string; url: string }[];

  // constructor is called when Angular creates this component;
  // Angular hands us the service that talks to the scanner API.
  constructor(private scannerApi: ScannerApiService) {
    this.samples = [
      { label: 'Test page with problems', url: this.scannerApi.getTestPageUrl('bad-page.html') },
      { label: 'Test page without problems', url: this.scannerApi.getTestPageUrl('good-page.html') }
    ];
  }

  // Runs once when the page opens: loads the saved logins for the form.
  // If the API is offline the list stays empty; the scan itself will
  // then show the "cannot reach the API" message.
  ngOnInit(): void {
    this.loadSessions();
    this.loadFlows();
  }

  // Asks the API for the user flows. If it is offline the list stays empty.
  loadFlows(): void {
    this.scannerApi.listFlows().subscribe({
      next: flows => this.flows = flows,
      error: () => this.flows = []
    });
  }

  // Runs when the user clicks "Run" on a flow: runs it and shows the result.
  runFlow(name: string): void {
    this.crawlPolling?.unsubscribe();
    this.crawl = null;
    this.flowRun = null;
    this.report = null;
    this.errorMessage = '';
    this.isScanning = true;
    this.runningFlowName = name;
    this.statusMessage = 'Running flow ' + name + '.';

    this.scannerApi.runFlow(name).subscribe({
      next: run => {
        this.flowRun = run;
        this.isScanning = false;
        this.runningFlowName = null;
        this.statusMessage = 'Flow ' + name + ' ' + run.status + ': ' + run.totals.scans + ' states scanned, ' +
          run.totals.errors + ' errors, ' + run.totals.checksFailed + ' keyboard checks failed.';
      },
      error: (error: Error) => {
        this.runningFlowName = null;
        this.showError('Could not run the flow.', error);
      }
    });
  }

  // Asks the API for the saved logins.
  loadSessions(): void {
    this.scannerApi.listSessions().subscribe({
      next: sessions => this.sessions = sessions,
      error: () => this.sessions = []
    });
  }

  // Ends the progress checks when the page is closed.
  ngOnDestroy(): void {
    this.crawlPolling?.unsubscribe();
  }

  // Runs when the form sends a URL: calls the API and stores the result.
  startScan(request: ScanRequest): void {
    if (request.crawl) {
      this.startCrawl(request);
      return;
    }
    this.crawlPolling?.unsubscribe();
    this.crawl = null;   // a single-page scan replaces an old crawl
    this.flowRun = null; // or flow result
    this.isScanning = true;
    this.errorMessage = '';
    this.statusMessage = 'Scanning ' + request.url + (request.session ? ' logged in as "' + request.session + '"' : '') +
      '. This usually takes 5 to 15 seconds.';

    this.scannerApi.scanPage(request).subscribe({
      // Success: show the new report.
      next: report => {
        this.report = report;
        this.isScanning = false;
        this.statusMessage = 'Scan finished: ' + report.summary.errors + ' errors and ' +
          report.summary.warnings + ' items to review.';
      },
      // Failure (API offline, bad URL, page did not load): show why.
      error: (error: Error) => {
        this.errorTitle = 'Could not scan the page.';
        // A failed login scan may mean a session ran out: refresh the list.
        if (request.session) this.loadSessions();
        this.errorMessage = error.message;
        this.isScanning = false;
        this.statusMessage = 'Scan failed.';
      }
    });
  }

  // Starts a whole-site scan, then asks for its progress every 2 seconds
  // until it is no longer running.
  private startCrawl(request: ScanRequest): void {
    this.crawlPolling?.unsubscribe();
    this.flowRun = null;
    this.isScanning = true;
    this.errorMessage = '';
    this.report = null; // a page's report appears again when one is chosen
    this.statusMessage = 'Scanning the whole site from ' + request.url + '. This can take several minutes.';

    this.scannerApi.startCrawl(request).subscribe({
      next: started => {
        this.crawl = started;
        this.crawlPolling = timer(CRAWL_POLL_INTERVAL_MS, CRAWL_POLL_INTERVAL_MS).pipe(
          switchMap(() => this.scannerApi.getCrawl(started.crawlId)),
          takeWhile(crawl => crawl.status === 'running', true) // true = also deliver the final one
        ).subscribe({
          next: crawl => {
            this.crawl = crawl;
            if (crawl.status !== 'running') this.finishCrawl(crawl);
          },
          error: (error: Error) => this.showError('Lost track of the site scan.', error)
        });
      },
      error: (error: Error) => this.showError('Could not start the site scan.', error)
    });
  }

  // Runs once when a crawl has ended: unlocks the form and announces the result.
  private finishCrawl(crawl: CrawlSummary): void {
    this.isScanning = false;
    this.isStoppingCrawl = false;
    this.statusMessage = 'Site scan ' + crawl.status + ': ' + crawl.totals.pagesScanned + ' pages, ' +
      crawl.totals.errors + ' errors and ' + crawl.totals.warnings + ' items to review.';
    if (crawl.stopReason && /expired/.test(crawl.stopReason)) this.loadSessions();
  }

  // Shows an error box and unlocks the form.
  private showError(title: string, error: Error): void {
    this.errorTitle = title;
    this.errorMessage = error.message;
    this.isScanning = false;
    this.isStoppingCrawl = false;
    this.statusMessage = title;
  }

  // Runs when the user clicks "Stop" on a running crawl.
  stopCrawl(): void {
    if (!this.crawl) return;
    this.isStoppingCrawl = true;
    this.scannerApi.stopCrawl(this.crawl.crawlId).subscribe({
      next: crawl => this.crawl = crawl, // the progress checks pick up the end
      error: (error: Error) => this.showError('Could not stop the site scan.', error)
    });
  }

  // Runs when the user clicks "View" on a page of a crawl or a state of a
  // flow: loads that saved report and shows it below the table.
  openSavedScan(scanNumber: number): void {
    this.isLoadingPage = true;
    this.scannerApi.getScan(scanNumber).subscribe({
      next: report => {
        this.report = report;
        this.isLoadingPage = false;
        this.statusMessage = 'Showing the report of scan ' + scanNumber + '.';
        // Move to the report, so keyboard and screen-reader users land on it.
        setTimeout(() => document.getElementById('summary-heading')?.closest('section')?.scrollIntoView({ behavior: 'smooth' }));
      },
      error: (error: Error) => {
        this.isLoadingPage = false;
        this.errorTitle = 'Could not open the page report.';
        this.errorMessage = error.message;
      }
    });
  }

  // Runs when the user clicks "Download PDF": asks the API to turn the
  // current report into a PDF, then saves it to the user's computer.
  exportPdf(): void {
    if (!this.report) return; // nothing to export yet
    const report = this.report;
    this.isExporting = true;
    this.errorMessage = '';
    this.statusMessage = 'Creating the PDF report.';

    this.scannerApi.exportReportAsPdf(report).subscribe({
      // Success: hand the file to the browser as a download.
      next: pdfFile => {
        this.saveFile(pdfFile, this.scannerApi.buildPdfFileName(report));
        this.isExporting = false;
        this.statusMessage = 'PDF report downloaded.';
      },
      // Failure (API offline, browser crashed): show why.
      error: (error: Error) => {
        this.errorTitle = 'Could not export the report.';
        this.errorMessage = error.message;
        this.isExporting = false;
        this.statusMessage = 'PDF export failed.';
      }
    });
  }

  // Saves a file by creating a temporary link to it and "clicking" it.
  // This is the standard way to start a download from JavaScript.
  private saveFile(file: Blob, fileName: string): void {
    const fileUrl = URL.createObjectURL(file);  // a temporary address for the file
    const link = document.createElement('a');
    link.href = fileUrl;
    link.download = fileName;                   // "download" = save, don't open
    link.click();
    URL.revokeObjectURL(fileUrl);               // free the memory afterwards
  }
}
