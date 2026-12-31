// =====================================================================
// crawl-results.component.ts
// ---------------------------------------------------------------------
// Shows a whole-site scan (crawl): its progress while it runs, the
// rules broken on the most pages, and a table of every page with a
// "View" button that opens that page's full report below.
// It only displays what the parent passes in; the parent asks the API.
// =====================================================================
import { Component, EventEmitter, Input, Output } from '@angular/core';
import { DatePipe } from '@angular/common'; // for formatting dates
import { CrawlPage, CrawlSummary } from '../../models/scan-report.model';

// Most rows of "rules broken on the most pages" shown at once.
const TOP_RULES_SHOWN = 8;

// @Component tells Angular this class is a UI component
@Component({
  selector: 'app-crawl-results',  // the HTML tag used to place this component
  standalone: true,               // modern Angular — no NgModule needed
  imports: [DatePipe],
  templateUrl: './crawl-results.component.html',
  styleUrls: ['./crawl-results.component.scss']
})
export class CrawlResultsComponent {

  // The crawl to show. "!" tells TypeScript the parent always sets it.
  @Input({ required: true }) crawl!: CrawlSummary;

  // The scan number whose report is open below, to highlight its row.
  @Input() selectedScanNumber: number | null = null;

  // True while the Stop request is on its way, to disable the button.
  @Input() isStopping = false;

  // Tells the parent to stop the crawl.
  @Output() stopRequested = new EventEmitter<void>();

  // Tells the parent to open the report of one page (its scan number).
  @Output() pageSelected = new EventEmitter<number>();

  // Pages that are finished (scanned, failed or skipped), for the progress bar.
  get finishedCount(): number {
    return this.crawl.pages.filter(page => page.status !== 'scanning').length;
  }

  // Progress in percent. The real total is unknown until the crawl ends
  // (new links keep turning up), so the page limit is used as the total.
  get progressPercent(): number {
    if (this.crawl.status !== 'running') return 100;
    return Math.min(100, Math.round(this.finishedCount / this.crawl.settings.maxPages * 100));
  }

  // The rules on the most pages, for the short "fix these first" table.
  get topRules() {
    return this.crawl.topRules.slice(0, TOP_RULES_SHOWN);
  }

  // Pages sorted by errors (worst first), with pages still scanning at the end.
  get sortedPages(): CrawlPage[] {
    const order = (page: CrawlPage) => page.status === 'scanned' ? 0 : page.status === 'scanning' ? 2 : 1;
    return [...this.crawl.pages].sort((first, second) =>
      order(first) - order(second) || (second.errors ?? 0) - (first.errors ?? 0));
  }

  // Links not followed, in total (shown in one short sentence).
  get skippedTotal(): number {
    const skipped = this.crawl.skippedLinks;
    return skipped.excluded + skipped.offSite + skipped.file + skipped.loginPage + skipped.notScanned;
  }

  // The page address without the site part, e.g. "/account/settings".
  shortAddress(page: CrawlPage): string {
    try {
      const address = new URL(page.url);
      return (address.pathname + address.search + address.hash) || '/';
    } catch {
      return page.url;
    }
  }

  // Bootstrap colour class for the status badge.
  statusClass(): string {
    switch (this.crawl.status) {
      case 'running': return 'text-bg-primary';
      case 'done': return 'text-bg-success';
      case 'stopped': return 'text-bg-warning';
      default: return 'text-bg-danger';
    }
  }
}
