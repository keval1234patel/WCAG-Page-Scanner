// =====================================================================
// scanner-api.service.ts
// ---------------------------------------------------------------------
// Talks to the Node scanner API (scanner-api). Components call this
// service instead of making HTTP requests themselves, so the API's
// address and error handling live in one place.
// =====================================================================
import { Injectable } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Observable, catchError, throwError } from 'rxjs';
import { CrawlSummary, FlowInfo, FlowRun, SavedSession, ScanReport, ScanRequest } from '../models/scan-report.model';

// Address of the scanner API started with "npm start" in scanner-api.
export const SCANNER_API_BASE_URL = 'http://localhost:3000';

// @Injectable makes this service available everywhere in the app
// (providedIn: 'root' = one shared copy for the whole app).
@Injectable({ providedIn: 'root' })
export class ScannerApiService {

  // Angular hands us its HttpClient, which sends the web requests.
  constructor(private http: HttpClient) {}

  // Asks the API to scan one page and returns the report.
  // request.session (optional) = a saved login, to scan a page behind a login.
  // If anything goes wrong, the error carries a message a person can read.
  scanPage(request: ScanRequest): Observable<ScanReport> {
    return this.http
      .post<ScanReport>(SCANNER_API_BASE_URL + '/api/scan', request)
      .pipe(catchError(error => throwError(() => new Error(this.describeError(error)))));
  }

  // Starts scanning a whole site. The API answers at once; ask for
  // progress with getCrawl() until the status is no longer "running".
  startCrawl(request: ScanRequest): Observable<CrawlSummary> {
    const body = { url: request.url, session: request.session, ...request.crawl };
    return this.http
      .post<CrawlSummary>(SCANNER_API_BASE_URL + '/api/crawl', body)
      .pipe(catchError(error => throwError(() => new Error(this.describeError(error)))));
  }

  // The latest progress of a crawl.
  getCrawl(crawlId: string): Observable<CrawlSummary> {
    return this.http
      .get<CrawlSummary>(SCANNER_API_BASE_URL + '/api/crawls/' + encodeURIComponent(crawlId))
      .pipe(catchError(error => throwError(() => new Error(this.describeError(error)))));
  }

  // Asks a running crawl to stop after the pages it is scanning now.
  stopCrawl(crawlId: string): Observable<CrawlSummary> {
    return this.http
      .post<CrawlSummary>(SCANNER_API_BASE_URL + '/api/crawls/' + encodeURIComponent(crawlId) + '/stop', {})
      .pipe(catchError(error => throwError(() => new Error(this.describeError(error)))));
  }

  // One saved scan report by its number (e.g. one page of a crawl).
  getScan(scanNumber: number): Observable<ScanReport> {
    return this.http
      .get<ScanReport>(SCANNER_API_BASE_URL + '/api/scans/' + scanNumber)
      .pipe(catchError(error => throwError(() => new Error(this.describeError(error)))));
  }

  // The user flows in scanner-api/flows/.
  listFlows(): Observable<FlowInfo[]> {
    return this.http
      .get<FlowInfo[]>(SCANNER_API_BASE_URL + '/api/flows')
      .pipe(catchError(error => throwError(() => new Error(this.describeError(error)))));
  }

  // Runs one flow; the answer arrives when the flow has finished.
  runFlow(name: string): Observable<FlowRun> {
    return this.http
      .post<FlowRun>(SCANNER_API_BASE_URL + '/api/flows/' + encodeURIComponent(name) + '/run', {})
      .pipe(catchError(error => throwError(() => new Error(this.describeError(error)))));
  }

  // The logins saved with "npm run login" (names and dates only).
  listSessions(): Observable<SavedSession[]> {
    return this.http
      .get<SavedSession[]>(SCANNER_API_BASE_URL + '/api/sessions')
      .pipe(catchError(error => throwError(() => new Error(this.describeError(error)))));
  }

  // Sends a report back to the API and receives it as a PDF file.
  // responseType 'blob' = "give me the raw file", not JSON.
  exportReportAsPdf(report: ScanReport): Observable<Blob> {
    return this.http
      .post(SCANNER_API_BASE_URL + '/api/report/pdf', report, { responseType: 'blob' })
      .pipe(catchError(error => this.readBlobError(error)));
  }

  // Builds a file name such as "wcag-report-www.gov.uk-2026-12-31.pdf".
  buildPdfFileName(report: ScanReport): string {
    let host = 'page';
    try {
      host = new URL(report.finalUrl).hostname;
    } catch {
      // Unusual URL: keep the generic name.
    }
    const date = report.scannedAt.slice(0, 10); // "2026-12-31"
    return ('wcag-report-' + host + '-' + date + '.pdf').replace(/[^a-z0-9.\-]/gi, '_');
  }

  // With responseType 'blob', error answers also arrive as a file (Blob),
  // so we read its text first to get the API's { error: "..." } message.
  private readBlobError(error: HttpErrorResponse): Observable<never> {
    if (error.error instanceof Blob) {
      return new Observable<never>(subscriber => {
        error.error.text()
          .then((text: string) => {
            let message = 'Could not create the PDF (HTTP ' + error.status + ').';
            try {
              message = JSON.parse(text).error || message; // use the API's message if there is one
            } catch {
              // Not JSON: keep the general message.
            }
            subscriber.error(new Error(message));
          })
          .catch(() => subscriber.error(new Error('Could not create the PDF.')));
      });
    }
    return throwError(() => new Error(this.describeError(error)));
  }

  // Builds the address of a sample test page served by the API.
  getTestPageUrl(fileName: string): string {
    return SCANNER_API_BASE_URL + '/test-pages/' + fileName;
  }

  // Turns an HTTP error into a short, friendly sentence.
  private describeError(error: HttpErrorResponse): string {
    // Status 0 = no answer at all: the API is not running.
    if (error.status === 0) {
      return 'Cannot reach the scanner API at ' + SCANNER_API_BASE_URL +
        '. Start it with "npm start" in the scanner-api folder.';
    }
    // The API sends { error: "..." } for problems it understands
    // (bad URL, page could not load, browser missing).
    if (error.error && typeof error.error.error === 'string') {
      return error.error.error;
    }
    return 'The scan failed (HTTP ' + error.status + ').';
  }
}
