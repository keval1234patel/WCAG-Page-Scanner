// =====================================================================
// scan-form.component.ts
// ---------------------------------------------------------------------
// The box at the top of the page where the user types a URL and
// presses "Scan page". It does not scan anything itself: it tells the
// parent (AppComponent) which URL to scan, through an @Output event.
// =====================================================================
import { Component, EventEmitter, Input, Output } from '@angular/core';
import { FormsModule } from '@angular/forms'; // needed for [(ngModel)]
import { SavedSession, ScanRequest } from '../../models/scan-report.model';

// One ready-made example the user can scan with a single click.
interface SampleTarget {
  label: string;   // button text
  url: string;     // page to scan
}

// @Component tells Angular this class is a UI component
@Component({
  selector: 'app-scan-form',     // the HTML tag used to place this component
  standalone: true,              // modern Angular — no NgModule needed
  imports: [FormsModule],        // lets the input box use [(ngModel)]
  templateUrl: './scan-form.component.html',
  styleUrls: ['./scan-form.component.scss']
})
export class ScanFormComponent {

  // True while a scan is running: the parent sets it, and we use it to
  // disable the form so the same scan cannot be started twice.
  @Input() isScanning = false;

  // Ready-made examples, passed in by the parent (they need the API address).
  @Input() samples: SampleTarget[] = [];

  // Logins saved with "npm run login", passed in by the parent.
  // The "Log in with" list only appears when there is at least one.
  @Input() sessions: SavedSession[] = [];

  // Sends the chosen URL (and saved login, if any) up to the parent.
  @Output() scanRequested = new EventEmitter<ScanRequest>();

  // The text currently in the URL box (kept in sync by ngModel).
  url = '';

  // Name of the chosen saved login, or '' to scan as a logged-out visitor.
  sessionName = '';

  // "Scan the whole site": follow the links from this page (a crawl).
  crawlSite = false;

  // Crawl limits, with the same defaults as the API.
  maxPages = 50;
  maxDepth = 3;

  // A short message shown under the box when the input is unusable.
  validationMessage = '';

  // Runs when the form is submitted (button click or Enter key).
  submitScan(): void {
    const trimmedUrl = this.url.trim();

    // An empty box: explain instead of sending a useless request.
    if (!trimmedUrl) {
      this.validationMessage = 'Enter the address of the page you want to check.';
      return;
    }
    // Crawl limits must be whole numbers inside the API's limits.
    if (this.crawlSite && !(this.isWhole(this.maxPages, 1, 500) && this.isWhole(this.maxDepth, 0, 10))) {
      this.validationMessage = 'Pages must be 1 to 500 and link depth 0 to 10.';
      return;
    }
    this.validationMessage = '';

    // Let the parent run the scan; leave out what is not used.
    const request: ScanRequest = { url: trimmedUrl };
    if (this.sessionName) request.session = this.sessionName;
    if (this.crawlSite) request.crawl = { maxPages: this.maxPages, maxDepth: this.maxDepth };
    this.scanRequested.emit(request);
  }

  // Fills in a sample URL and starts the scan straight away.
  scanSample(sample: SampleTarget): void {
    this.url = sample.url;
    this.sessionName = ''; // the samples are public pages
    this.crawlSite = false; // and single pages
    this.submitScan();
  }

  // True for a whole number from min to max (number inputs can hold anything).
  private isWhole(value: number, min: number, max: number): boolean {
    return Number.isInteger(value) && value >= min && value <= max;
  }
}
