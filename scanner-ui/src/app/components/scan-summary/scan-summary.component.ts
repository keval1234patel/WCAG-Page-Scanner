// =====================================================================
// scan-summary.component.ts
// ---------------------------------------------------------------------
// Shows the headline numbers of a scan (errors, warnings, rules
// affected, time) plus which checks ran. It only displays data that
// the parent passes in; it never changes it.
// =====================================================================
import { Component, EventEmitter, Input, Output } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common'; // for formatting dates and numbers
import { ScanReport } from '../../models/scan-report.model';

// Number of milliseconds in one second, used to show the scan time.
const MILLISECONDS_PER_SECOND = 1000;

// @Component tells Angular this class is a UI component
@Component({
  selector: 'app-scan-summary',  // the HTML tag used to place this component
  standalone: true,              // modern Angular — no NgModule needed
  imports: [DatePipe, DecimalPipe],
  templateUrl: './scan-summary.component.html',
  styleUrls: ['./scan-summary.component.scss']
})
export class ScanSummaryComponent {

  // The report to show. "!" tells TypeScript the parent always sets it.
  @Input({ required: true }) report!: ScanReport;

  // True while the PDF is being made: disables the button and shows a spinner.
  @Input() isExporting = false;

  // Tells the parent the user clicked "Download PDF". The parent does
  // the work, because it owns the report and the API service.
  @Output() exportPdfRequested = new EventEmitter<void>();

  // Scan time in seconds (e.g. 4.2), for the "Scan time" card.
  get durationSeconds(): number {
    return this.report.durationMs / MILLISECONDS_PER_SECOND;
  }

  // Checks that crashed. Shown as a warning, so a crash is never
  // mistaken for "no problems found".
  get failedChecks() {
    return this.report.checksRun.filter(check => check.status === 'failed');
  }

  // True when the server answered with an error page (404, 500…),
  // which means we scanned the error page and not the real one.
  get isErrorPage(): boolean {
    return this.report.httpStatus !== null && this.report.httpStatus >= 400;
  }
}
