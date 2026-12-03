import { chromium } from "playwright";
import { discoverAdapterTests, runAdapterTestFile } from "../../../../packages/adapter-runtime/src/test-runner.js";
import { PlaywrightAdapterDriver } from "../../../browser-worker/src/playwright/adapter-driver.js";

async function main(): Promise<void> {
  const adaptersDir = process.argv[2] ?? "./adapters";
  const suites = discoverAdapterTests(adaptersDir);

  if (suites.length === 0) {
    console.log(`No adapter test specs found under ${adaptersDir}`);
    return;
  }

  const browser = await chromium.launch({ headless: true });
  let failed = 0;

  try {
    for (const suite of suites) {
      const context = await browser.newContext();
      const page = await context.newPage();
      const driver = new PlaywrightAdapterDriver(page);
      try {
        const result = await runAdapterTestFile(suite.testFile, driver, suite.adapterFile);
        if (result.passed) {
          console.log(`PASS ${result.adapterId} (${result.action}) - ${suite.testFile}`);
        } else {
          failed += 1;
          console.error(`FAIL ${result.adapterId} (${result.action}) - ${suite.testFile}`);
          for (const err of result.errors) {
            console.error(`  - ${err}`);
          }
        }
      } catch (error) {
        failed += 1;
        console.error(`ERROR ${suite.testFile}:`, error);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }

  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((error) => {
  console.error("Adapter test runner failed:", error);
  process.exit(1);
});
