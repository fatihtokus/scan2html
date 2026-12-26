#!/usr/bin/env node
// Critical-path smoke test: generates a real report with the real Go binary
// using the real built frontend bundle, then loads it in a real browser and
// asserts it didn't crash. Run this before every release.
//
// This exists because a frontend build-tooling bump (Vite 8's Rolldown/Oxc
// bundler mis-compiling antd's cssinjs) shipped a report that threw
// "TypeError: e is not a function" on every single report, in every theme,
// even with the plain bundled sample data -- and nothing in the existing
// Go test suite or `tsc`/`vite build` could have caught it, because the
// bundle built and typechecked fine; it just crashed at runtime in a real
// browser. See bugs.md.
//
// Usage: node test/e2e/run.mjs
// Env:
//   SKIP_FRONTEND_BUILD=1  skip `npm run build` (assume dist/ is current)
//   SKIP_GO_BUILD=1        skip building the scan2html binary
//   ARTIFACTS_DIR=<path>   where to write screenshots (default: test/e2e/artifacts)

import { chromium } from 'playwright';
import { execFileSync, execSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const artifactsDir = process.env.ARTIFACTS_DIR || path.join(repoRoot, 'test/e2e/artifacts');
mkdirSync(artifactsDir, { recursive: true });

function run(cmd, opts = {}) {
  console.log(`$ ${cmd}`);
  execSync(cmd, { stdio: 'inherit', cwd: repoRoot, ...opts });
}

// --- 1. Build the real artifacts a release ships ---------------------------

if (!process.env.SKIP_FRONTEND_BUILD) {
  run('npm ci', { cwd: path.join(repoRoot, 'src/frontend-app') });
  run('npm run build', { cwd: path.join(repoRoot, 'src/frontend-app') });
}

const workDir = mkdtempSync(path.join(tmpdir(), 'scan2html-e2e-'));
const reportTemplatePath = path.join(workDir, 'report_template.html');
run(`bash scripts/assemble-report-template.sh "${reportTemplatePath}"`);

const binPath = path.join(workDir, 'scan2html');
if (!process.env.SKIP_GO_BUILD) {
  run(`go build -o "${binPath}" .`);
}
// common.ReadPluginFile resolves report_template.html relative to the
// binary's own directory, not the cwd -- reportTemplatePath is already
// written into workDir alongside it, right where it needs to be.

// --- 2. Critical-path scenarios ---------------------------------------------
// Each scenario generates a report from a real fixture and asserts:
//   - zero JS errors (pageerror or console.error) anywhere during load
//   - the app shell actually mounted (#menu / #content present)
//   - the menu badge count for the relevant category is > 0 (data loaded,
//     not just "rendered a blank shell without crashing")
// extraChecks can assert on page content for feature-specific regressions.

const scenarios = [
  {
    name: 'vulnerabilities (light)',
    args: ['generate', '--from', 'test/data/default/results.json'],
    menuCategory: 'Vulnerabilities',
  },
  {
    name: 'vulnerabilities (dark)',
    args: ['generate', '--dark-mode', '--from', 'test/data/default/results.json'],
    menuCategory: 'Vulnerabilities',
    extraChecks: async (page) => {
      const theme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
      if (theme !== 'dark') throw new Error(`expected data-theme="dark", got ${JSON.stringify(theme)}`);
    },
  },
  {
    name: 'licenses',
    args: ['generate', '--from', 'test/data/default/image-license.json'],
    menuCategory: 'Licenses',
  },
  {
    name: 'supply chain SBOM',
    args: ['generate', '--from', 'test/data/sbom/alpine-spdx.json'],
    menuCategory: 'Supply Chain SBOM(spdx)',
  },
  {
    name: 'k8s cluster',
    args: ['generate', '--from', 'test/data/k8s/results_k8s_all.json'],
    menuCategory: 'Misconfiguration Summary',
  },
  {
    name: 'k8s operator CRD report (Namespace/Kind/Name columns)',
    args: ['generate', '--from', 'test/data/k8s/operator/vulnerability-reports.json'],
    menuCategory: 'Vulnerabilities',
    extraChecks: async (page) => {
      const bodyText = await page.locator('.ant-table-tbody').first().innerText();
      for (const expected of ['default', 'ReplicaSet', 'nginx-deployment']) {
        if (!bodyText.includes(expected)) {
          throw new Error(`expected operator Namespace/Kind/Name data "${expected}" in table, got: ${bodyText.slice(0, 500)}`);
        }
      }
    },
  },
];

// --- 3. Run each scenario in a real browser ---------------------------------

const browser = await chromium.launch();
const results = [];

for (const scenario of scenarios) {
  const slug = scenario.name.replace(/[^a-z0-9]+/gi, '-');
  const outFile = path.join(workDir, `${slug}.html`);
  const errors = [];

  try {
    execFileSync(binPath, [...scenario.args, '--output', outFile], { cwd: repoRoot, stdio: 'pipe' });

    // generateReportName appends a timestamp on collision; be defensive.
    const produced = existsSync(outFile)
      ? outFile
      : path.join(workDir, readdirSync(workDir).find((f) => f.startsWith(slug)) ?? '');
    if (!existsSync(produced)) throw new Error(`no report file produced for "${scenario.name}"`);

    const page = await browser.newContext().then((c) => c.newPage());
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });

    await page.goto('file://' + path.resolve(produced), { waitUntil: 'networkidle' });
    await page.waitForSelector('#menu', { timeout: 10000 });
    await page.waitForTimeout(500); // let post-mount effects (data load) settle

    if (errors.length > 0) {
      throw new Error(`${errors.length} JS error(s) during render:\n  ${errors.join('\n  ')}`);
    }

    const menuText = await page.locator('#menu').innerText();
    const re = new RegExp(`${scenario.menuCategory.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\((\\d+)`);
    const match = menuText.match(re);
    const count = match ? parseInt(match[1], 10) : 0;
    if (!(count > 0)) {
      throw new Error(`expected "${scenario.menuCategory}" count > 0 in menu, got menu text: ${menuText}`);
    }

    if (scenario.extraChecks) {
      await scenario.extraChecks(page);
    }

    await page.screenshot({ path: path.join(artifactsDir, `${slug}.png`), fullPage: true });
    await page.close();

    results.push({ name: scenario.name, ok: true });
    console.log(`✓ ${scenario.name}`);
  } catch (err) {
    results.push({ name: scenario.name, ok: false, error: err.message });
    console.error(`✗ ${scenario.name}\n  ${err.message}`);
  }
}

await browser.close();

// --- 4. Summary --------------------------------------------------------------

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} scenarios passed`);
if (failed.length > 0) {
  console.error(`\nFAILED:`);
  for (const f of failed) console.error(`  - ${f.name}: ${f.error}`);
  process.exit(1);
}
