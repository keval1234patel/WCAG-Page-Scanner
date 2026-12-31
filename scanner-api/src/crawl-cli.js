// =====================================================================
// crawl-cli.js
// ---------------------------------------------------------------------
// Scan a whole site from the terminal by following its links:
//   npm run crawl -- https://myapp.com/dashboard --session myapp
//   npm run crawl -- https://example.com --max-pages 20 --max-depth 2
//   npm run crawl -- https://myapp.com --session myapp --exclude /admin --exclude reset
//   npm run crawl -- --list                        list saved crawls
//
// Press Ctrl+C once to finish the pages being scanned and stop.
// See crawler.js for the safety rules (only plain links, no logout…).
// =====================================================================
const { startCrawl, listCrawls, DEFAULT_SETTINGS, SETTING_LIMITS } = require('./crawler');
const { closeBrowser } = require('./scanner');

// Options that take a value, e.g. "--max-pages 20".
const VALUE_OPTIONS = ['--session', '--max-pages', '--max-depth', '--concurrency', '--exclude'];

// Reads the command line into { url, session, maxPages, …, exclude: [] }.
function readArguments(args) {
  const result = { exclude: [] };
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (VALUE_OPTIONS.includes(arg)) {
      const value = args[++index];
      if (value === undefined || value.startsWith('--')) throw new Error(arg + ' needs a value.');
      if (arg === '--exclude') result.exclude.push(value);
      else result[arg.slice(2).replace(/-(\w)/g, (match, letter) => letter.toUpperCase())] = value; // --max-pages → maxPages
    } else if (!arg.startsWith('--') && !result.url) {
      result.url = arg;
    }
  }
  return result;
}

// Prints one line per finished page, e.g. "[3/50] scan 14  2 errors, 1 to review  /account".
function printPageLine(crawl, page) {
  const number = '[' + crawl.pages.filter(item => item.status !== 'scanning').length + '/' + crawl.settings.maxPages + ']';
  const where = page.url.replace(new URL(crawl.startUrl).origin, '') || '/';
  if (page.status === 'scanned') {
    console.log(number + ' scan ' + page.scanNumber + '  ' + page.errors + ' errors, ' + page.warnings + ' to review  ' + where);
  } else {
    console.log(number + ' ' + page.status.toUpperCase() + '  ' + where + '  (' + page.error + ')');
  }
}

// Prints the final summary of the crawl.
function printSummary(crawl) {
  const { totals, skippedLinks } = crawl;
  console.log('\n' + '='.repeat(60));
  console.log('Crawl ' + crawl.crawlId + ' ' + crawl.status.toUpperCase() + (crawl.session ? ' (session "' + crawl.session + '")' : ''));
  if (crawl.stopReason) console.log('Reason: ' + crawl.stopReason);
  console.log(totals.pagesScanned + ' pages scanned, ' + totals.pagesFailed + ' failed | ' + totals.errors + ' errors, ' + totals.warnings + ' to review in total');

  if (crawl.topRules.length) {
    console.log('\nRules broken on the most pages (fix shared templates first):');
    for (const rule of crawl.topRules.slice(0, 10)) {
      console.log('  ' + rule.ruleId.padEnd(7) + rule.name + ' (' + rule.level + '): ' + rule.pages + ' pages, ' + rule.findings + ' findings');
    }
  }

  const worst = crawl.pages.filter(page => page.status === 'scanned').sort((first, second) => second.errors - first.errors).slice(0, 5);
  if (worst.length) {
    console.log('\nPages with the most errors:');
    for (const page of worst) console.log('  scan ' + String(page.scanNumber).padEnd(5) + page.errors + ' errors  ' + page.url);
  }

  console.log('\nLinks not followed: ' + skippedLinks.excluded + ' excluded for safety, ' + skippedLinks.offSite + ' other sites, ' +
    skippedLinks.file + ' files, ' + skippedLinks.loginPage + ' login page, ' + skippedLinks.notScanned + ' over the page limit or after stopping.');
  if (crawl.excludedExamples.length) console.log('Examples of excluded links: ' + crawl.excludedExamples.slice(0, 5).join(', '));
  console.log('\nEach page is a normal scan: use its scan number with the agents, e.g. "Use the false-alarm-checker agent on scan N".');
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--list')) {
    const crawls = listCrawls();
    if (crawls.length === 0) console.log('No saved crawls yet.');
    for (const crawl of crawls) {
      console.log(crawl.crawlId + ' | ' + crawl.status + ' | ' + crawl.totals.pagesScanned + ' pages, ' + crawl.totals.errors + ' errors | ' +
        (crawl.session ? 'session ' + crawl.session + ' | ' : '') + crawl.startUrl);
    }
    return;
  }

  let options;
  try {
    options = readArguments(args);
  } catch (error) {
    options = { error: error.message };
  }
  if (!options.url || options.error) {
    if (options.error) console.log(options.error);
    console.log('Usage: npm run crawl -- <start URL> [--session <name>] [--max-pages N] [--max-depth N] [--exclude <text>]...');
    console.log('Defaults: ' + DEFAULT_SETTINGS.maxPages + ' pages (max ' + SETTING_LIMITS.maxPages + '), depth ' +
      DEFAULT_SETTINGS.maxDepth + ' (max ' + SETTING_LIMITS.maxDepth + '), ' + DEFAULT_SETTINGS.concurrency + ' pages at a time.');
    process.exitCode = 1;
    return;
  }

  try {
    const { crawl, done, stop } = await startCrawl(options.url, { ...options, onProgress: (live, page) => page && printPageLine(live, page) });
    console.log('Crawl ' + crawl.crawlId + ': up to ' + crawl.settings.maxPages + ' pages, ' + crawl.settings.maxDepth +
      ' links deep, from ' + crawl.startUrl + (crawl.session ? ' with session "' + crawl.session + '"' : '') + '. Ctrl+C to stop.\n');

    // First Ctrl+C: finish the current pages and stop. Second: quit at once.
    process.once('SIGINT', () => {
      console.log('\nStopping after the pages being scanned now (press Ctrl+C again to quit at once)...');
      stop();
      process.once('SIGINT', () => process.exit(130));
    });

    printSummary(await done);
    if (crawl.status !== 'done') process.exitCode = 1;
  } catch (error) {
    // Bad URL, unknown session, bad settings, or no browser found.
    console.error('Crawl failed: ' + error.message);
    process.exitCode = 1;
  } finally {
    await closeBrowser(); // otherwise Chrome keeps the process alive
  }
}

main();
