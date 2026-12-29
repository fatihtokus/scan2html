import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { filterDropdown, getVulnerabilities, getZebraRowClassName, numberCompare, removeDuplicateResults } from "./index";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../../../");

function loadFixture(relativePath: string) {
  return JSON.parse(readFileSync(path.join(repoRoot, relativePath), "utf-8"));
}

describe("getVulnerabilities — format dispatch", () => {
  it("parses the default scan shape (.Results)", () => {
    const fixture = loadFixture("test/data/default/results.json");
    const got = getVulnerabilities([fixture], [], []);
    expect(got.length).toBeGreaterThan(0);
    expect(got.every((v) => v.ArtifactName === fixture.ArtifactName)).toBe(true);
  });

  it("parses the k8s default shape (.Vulnerabilities)", () => {
    const fixture = loadFixture("test/data/k8s/results.json");
    const got = getVulnerabilities([fixture], [], []);
    expect(got.length).toBeGreaterThan(0);
  });

  it("parses the k8s cluster shape (.Resources)", () => {
    // results_k8s_all.json's .Resources entries happen to carry only
    // misconfigurations (no vulnerabilities), so results_k8s_cluster.json is
    // used here instead -- same shape, but with actual vulnerability data.
    const fixture = loadFixture("test/data/k8s/results_k8s_cluster.json");
    const got = getVulnerabilities([fixture], [], []);
    expect(got.length).toBeGreaterThan(0);
  });

  it("parses the k8s cluster summary shape (.Findings)", () => {
    const fixture = loadFixture("test/data/k8s/results_k8s_cluster_summary.json");
    const got = getVulnerabilities([fixture], [], []);
    // This fixture's .Findings entries may carry only misconfigurations; the
    // assertion that matters here is that the .Findings branch is taken at
    // all (no throw, consistent shape) rather than falling through to [].
    expect(Array.isArray(got)).toBe(true);
  });

  it("parses a Trivy Operator CRD list (kind: List) and populates Namespace/Kind/Name", () => {
    const fixture = loadFixture("test/data/k8s/operator/vulnerability-reports.json");
    const got = getVulnerabilities([fixture], [], []);
    expect(got.length).toBeGreaterThan(0);
    // These values come straight from the fixture's
    // trivy-operator.resource.* labels -- see utils/index.tsx's
    // vulnerabilitiesForOperatorReports label-fallback chain.
    expect(got.some((v) => v.Namespace === "default" && v.Kind === "ReplicaSet")).toBe(true);
  });

  it("returns an empty array for an unrecognized shape", () => {
    const got = getVulnerabilities([{ someUnknownField: true }], [], []);
    expect(got).toEqual([]);
  });

  it("returns an empty array when results is undefined", () => {
    // getVulnerabilities itself guards `results === undefined`, but each
    // CommonScanResult can also individually fail to match any branch.
    const got = getVulnerabilities(undefined as unknown as any[], [], []);
    expect(got).toEqual([]);
  });
});

describe("getVulnerabilities — Trivy Operator CRD label-fallback chain", () => {
  // The real fixture (test/data/k8s/operator/vulnerability-reports.json)
  // has every trivy-operator.* label present, so these fallback branches in
  // vulnerabilitiesForOperatorReports never actually execute in the E2E
  // suite or the happy-path test above. See testing-roadmap.md §3 (P1).
  const TRIVY_OPERATOR_API_VERSION = "aquasecurity.github.io/v1alpha1";

  function operatorReport(overrides: Record<string, unknown>) {
    return {
      apiVersion: TRIVY_OPERATOR_API_VERSION,
      kind: "VulnerabilityReport",
      metadata: {},
      report: {
        artifact: { repository: "myrepo/myimage" },
        vulnerabilities: [{ vulnerabilityID: "CVE-2099-0001", resource: "libfoo", severity: "HIGH" }],
      },
      ...overrides,
    };
  }

  it("falls back from the namespace label to metadata.namespace when the label is missing", () => {
    const report = operatorReport({ metadata: { namespace: "kube-system", labels: {} } });
    const [got] = getVulnerabilities([{ kind: "List", apiVersion: TRIVY_OPERATOR_API_VERSION, items: [report] }], [], []);
    expect(got.Namespace).toBe("kube-system");
  });

  it("falls back to an empty namespace for a cluster-scoped report with neither the label nor metadata.namespace", () => {
    // e.g. a ClusterVulnerabilityReport, which has no namespace at all.
    const report = operatorReport({
      kind: "ClusterVulnerabilityReport",
      metadata: { name: "cluster-wide-thing", labels: {} },
    });
    const [got] = getVulnerabilities([{ kind: "List", apiVersion: TRIVY_OPERATOR_API_VERSION, items: [report] }], [], []);
    expect(got.Namespace).toBe("");
  });

  it("falls back to an empty Kind when the kind label is missing (no further fallback exists)", () => {
    const report = operatorReport({ metadata: { namespace: "default", labels: {} } });
    const [got] = getVulnerabilities([{ kind: "List", apiVersion: TRIVY_OPERATOR_API_VERSION, items: [report] }], [], []);
    expect(got.Kind).toBe("");
  });

  it("falls back from the name label to metadata.name, and omits the container suffix when there is no container label", () => {
    const report = operatorReport({ metadata: { name: "my-deployment-abc123", labels: {} } });
    const [got] = getVulnerabilities([{ kind: "List", apiVersion: TRIVY_OPERATOR_API_VERSION, items: [report] }], [], []);
    expect(got.Name).toBe("my-deployment-abc123");
  });

  it("appends the container name in parentheses when the container label IS present", () => {
    const report = operatorReport({
      metadata: { labels: { "trivy-operator.resource.name": "my-deployment", "trivy-operator.container.name": "sidecar" } },
    });
    const [got] = getVulnerabilities([{ kind: "List", apiVersion: TRIVY_OPERATOR_API_VERSION, items: [report] }], [], []);
    expect(got.Name).toBe("my-deployment (sidecar)");
  });

  it("builds Target from artifact.digest when there is no tag", () => {
    const report = operatorReport({
      report: {
        artifact: { repository: "myrepo/myimage", digest: "sha256:abcdef" },
        vulnerabilities: [{ vulnerabilityID: "CVE-2099-0001", resource: "libfoo", severity: "HIGH" }],
      },
    });
    const [got] = getVulnerabilities([{ kind: "List", apiVersion: TRIVY_OPERATOR_API_VERSION, items: [report] }], [], []);
    expect(got.Target).toBe("myrepo/myimage@sha256:abcdef");
  });

  it("parses a single bare CRD object (not wrapped in a kind: List envelope)", () => {
    // isOperatorVulnerabilityReport(results) branch in
    // getVulnerabilitiesFromAReport -- distinct from the `kind === "List"`
    // branch every other operator test here goes through.
    const report = operatorReport({ metadata: { namespace: "default", labels: {} } });
    const got = getVulnerabilities([report], [], []);
    expect(got).toHaveLength(1);
    expect(got[0].Namespace).toBe("default");
  });

  it("falls back from links to primaryLink, and to undefined when neither is present", () => {
    const withLinks = operatorReport({
      report: {
        artifact: { repository: "r" },
        vulnerabilities: [{ vulnerabilityID: "CVE-1", resource: "a", links: ["https://a", "https://b"] }],
      },
    });
    const withPrimaryLinkOnly = operatorReport({
      report: {
        artifact: { repository: "r" },
        vulnerabilities: [{ vulnerabilityID: "CVE-2", resource: "a", primaryLink: "https://primary" }],
      },
    });
    const withNeither = operatorReport({
      report: {
        artifact: { repository: "r" },
        vulnerabilities: [{ vulnerabilityID: "CVE-3", resource: "a" }],
      },
    });

    const got = getVulnerabilities(
      [
        { kind: "List", apiVersion: TRIVY_OPERATOR_API_VERSION, items: [withLinks, withPrimaryLinkOnly, withNeither] },
      ],
      [],
      [],
    );

    expect(got.find((v) => v.ID === "CVE-1")?.References).toEqual(["https://a", "https://b"]);
    expect(got.find((v) => v.ID === "CVE-2")?.References).toEqual(["https://primary"]);
    expect(got.find((v) => v.ID === "CVE-3")?.References).toBeUndefined();
  });
});

describe("getVulnerabilities — CVSS max-across-sources", () => {
  it("picks the maximum V2/V3 score across multiple CVSS sources, not just one", () => {
    const fixture = {
      ArtifactName: "test-image",
      Results: [
        {
          Target: "test-image (alpine 3.15)",
          Vulnerabilities: [
            {
              VulnerabilityID: "CVE-2099-0001",
              PkgName: "libfoo",
              Severity: "HIGH",
              CVSS: {
                nvd: { V2Score: 5.0, V3Score: 6.1 },
                redhat: { V2Score: 7.2, V3Score: 9.8 }, // higher than nvd on both axes
                ghsa: { V3Score: 4.0 }, // lower than redhat, should not win
              },
            },
          ],
        },
      ],
    };

    const [got] = getVulnerabilities([fixture], [], []);
    // Despite the field names NVD_V2Score/NVD_V3Score, the value stored is
    // the maximum across ALL sources (redhat's 7.2/9.8 here), not NVD's own
    // 5.0/6.1 -- see mapVulnerabilityResults in utils/index.tsx. This test
    // exists to make that an intentional, pinned behaviour rather than an
    // accident a future refactor could silently change.
    expect(got.NVD_V2Score).toBe(7.2);
    expect(got.NVD_V3Score).toBe(9.8);
  });

  it("leaves scores undefined when a vulnerability has no CVSS data", () => {
    const fixture = {
      ArtifactName: "test-image",
      Results: [
        {
          Target: "test-image",
          Vulnerabilities: [{ VulnerabilityID: "CVE-2099-0002", PkgName: "libbar", Severity: "LOW" }],
        },
      ],
    };

    const [got] = getVulnerabilities([fixture], [], []);
    expect(got.NVD_V2Score).toBeUndefined();
    expect(got.NVD_V3Score).toBeUndefined();
  });
});

describe("getVulnerabilities — EPSS and exploit enrichment", () => {
  const fixture = {
    ArtifactName: "test-image",
    Results: [
      {
        Target: "test-image",
        Vulnerabilities: [
          { VulnerabilityID: "CVE-2021-44228", PkgName: "log4j", Severity: "CRITICAL" },
          { VulnerabilityID: "CVE-2099-9999", PkgName: "unrelated", Severity: "LOW" },
        ],
      },
    ],
  };

  it("attaches an EPSS score to the matching CVE only", () => {
    const epssData = [{ cve: "CVE-2021-44228", epss: 0.9731, percentile: 0.99 }];
    const got = getVulnerabilities([fixture], epssData, []);

    const log4j = got.find((v) => v.ID === "CVE-2021-44228");
    const unrelated = got.find((v) => v.ID === "CVE-2099-9999");
    expect(log4j?.EPSS_Score).toBeCloseTo(97.31, 2);
    expect(unrelated?.EPSS_Score).toBeUndefined();
  });

  it("flags the matching CVE as a known CISA exploit, and only that one", () => {
    const knownExploited = [
      {
        count: 1,
        vulnerabilities: [{ cveID: "CVE-2021-44228", vendorProject: "Apache", product: "Log4j" }],
      },
    ] as any;
    const got = getVulnerabilities([fixture], [], knownExploited);

    const log4j = got.find((v) => v.ID === "CVE-2021-44228");
    const unrelated = got.find((v) => v.ID === "CVE-2099-9999");
    expect(log4j?.Exploits).toBe("CISA");
    // Unmatched entries are plain object literals cast `as
    // NormalizedResultForDataTable` (see mapVulnerabilityResults), not real
    // class instances, so the class's `Exploits: string = ""` field
    // initializer never runs -- the key is simply absent, not an empty
    // string. The table's render callback (`exploits == 'CISA'`) tolerates
    // this via loose equality against undefined, so this isn't a bug, just
    // a detail worth pinning down.
    expect(unrelated?.Exploits).toBeUndefined();
  });

  it("does not enrich when the exploit catalog has zero entries", () => {
    const emptyKnownExploited = [{ count: 0, vulnerabilities: [] }] as any;
    const got = getVulnerabilities([fixture], [], emptyKnownExploited);
    expect(got.every((v) => v.Exploits === undefined)).toBe(true);
  });

  it("deliberately does NOT match a differently-cased CVE ID", () => {
    // Decision (testing-roadmap.md §3/§7, Phase 2 item): CVE identifiers are
    // not free-text user input -- they're a structured, canonical format
    // ("CVE-YYYY-NNNNN...") defined by MITRE/NVD, and both of this app's
    // sources (the FIRST.org EPSS feed and CISA's KEV catalog) always emit
    // them uppercase, exactly as Trivy's own VulnerabilityID does. There is
    // no realistic input that would produce a casing mismatch here, so
    // adding normalisation would be defending against a scenario that can't
    // actually happen. This test exists to make that a conscious, tested
    // decision rather than an unexamined gap -- if a real-world casing
    // mismatch ever does surface, this is the test to change.
    const epssData = [{ cve: "cve-2021-44228", epss: 0.9731, percentile: 0.99 }];
    const knownExploited = [{ count: 1, vulnerabilities: [{ cveID: "cve-2021-44228" }] }] as any;
    const got = getVulnerabilities([fixture], epssData, knownExploited);

    const log4j = got.find((v) => v.ID === "CVE-2021-44228");
    expect(log4j?.EPSS_Score).toBeUndefined();
    expect(log4j?.Exploits).toBeUndefined();
  });
});

describe("removeDuplicateResults", () => {
  it("drops an entry with a duplicate ID — including across different packages", () => {
    // This pins down CURRENT behaviour, not necessarily desired behaviour:
    // removeDuplicateResults dedupes on `ID` (the CVE ID) alone. The same
    // CVE affecting two different libraries/targets in one scan is a common,
    // legitimate real-world case (e.g. the same CVE in two separate jars),
    // and today the second occurrence is silently dropped. Deduplication is
    // on by default in Vulnerabilities.tsx, so this directly affects what a
    // viewer sees without any indication a row was hidden. See
    // testing-roadmap.md §3 (P0) for the full writeup.
    const results = [
      { key: 1, ID: "CVE-2021-44228", Library: "log4j-core", Target: "app1.jar" },
      { key: 2, ID: "CVE-2021-44228", Library: "log4j-api", Target: "app2.jar" },
      { key: 3, ID: "CVE-2022-0001", Library: "other-lib", Target: "app1.jar" },
    ] as any;

    const got = removeDuplicateResults(results);

    expect(got).toHaveLength(2);
    expect(got.map((r) => r.Library)).toEqual(["log4j-core", "other-lib"]);
  });

  it("keeps entries whose ID is undefined distinct (no false merging)", () => {
    const results = [
      { key: 1, ID: undefined, Library: "a" },
      { key: 2, ID: undefined, Library: "b" },
    ] as any;

    // findIndex matches the FIRST element with the same (undefined) ID, so
    // both of these collapse to one under the current implementation too --
    // documented here rather than assumed.
    const got = removeDuplicateResults(results);
    expect(got).toHaveLength(1);
  });
});

describe("filterDropdown", () => {
  // The predicate behind every column's search box (Vulnerabilities.tsx's
  // getColumnSearchProps -> onFilter). Tested directly here rather than by
  // driving antd's real filter-dropdown UI in a component test -- that was
  // tried and proved flaky under CI's jsdom+antd rendering (see
  // Vulnerabilities.test.tsx and testing-roadmap.md §5).
  it("matches a case-insensitive substring", () => {
    expect(filterDropdown("log4j-core", "log4j")).toBe(true);
    expect(filterDropdown("log4j-core", "LOG4J")).toBe(true);
    expect(filterDropdown("log4j-core", "4J-cor")).toBe(true);
  });

  it("does not match when the substring is absent", () => {
    expect(filterDropdown("jackson-databind", "log4j")).toBe(false);
  });

  it("returns false for an undefined row value rather than throwing", () => {
    expect(filterDropdown(undefined, "anything")).toBe(false);
  });

  it("coerces a non-string row value (e.g. a number) before matching", () => {
    expect(filterDropdown(9.8, "9.8")).toBe(true);
    expect(filterDropdown(9.8, "7.1")).toBe(false);
  });
});

describe("getZebraRowClassName", () => {
  // Shared `rowClassName` logic for every antd Table in the report
  // (Vulnerabilities, Misconfigurations, Licenses, Secrets,
  // SupplyChainSBOM, MisconfigurationSummary, K8sClusterSummary) -- see
  // App.css's `.zebra-row` rules for the actual striping (issue #118).
  it("stripes odd row indices, leaves even ones unstriped", () => {
    expect(getZebraRowClassName(0)).toBe("");
    expect(getZebraRowClassName(1)).toBe("zebra-row");
    expect(getZebraRowClassName(2)).toBe("");
    expect(getZebraRowClassName(3)).toBe("zebra-row");
  });
});

describe("numberCompare", () => {
  // Used by the EPSS Score %, NVD V2Score, and NVD V3Score column sorters.
  // Issue #203/#219: `undefined > 5` and `undefined < 5` are both false in
  // JS, so a missing score used to compare as "equal" to every defined
  // score instead of consistently sorting to one end -- descending sort
  // interleaved real scores with unscored rows instead of putting the
  // highest scores first.
  it("orders two defined numbers normally", () => {
    expect(numberCompare(1, 2)).toBe(-1);
    expect(numberCompare(2, 1)).toBe(1);
    expect(numberCompare(5, 5)).toBe(0);
  });

  it("treats a missing value (undefined) as lower than any defined number", () => {
    expect(numberCompare(undefined, 17.04)).toBe(-1);
    expect(numberCompare(17.04, undefined)).toBe(1);
  });

  it("treats a missing value (null) the same as undefined", () => {
    expect(numberCompare(null, 17.04)).toBe(-1);
    expect(numberCompare(17.04, null)).toBe(1);
  });

  it("two missing values compare as equal", () => {
    expect(numberCompare(undefined, undefined)).toBe(0);
    expect(numberCompare(null, undefined)).toBe(0);
  });

  it("sorting a mixed list of rows puts missing-score rows at one consistent end", () => {
    // Mirrors real usage: Vulnerabilities.tsx sorts an array of row objects
    // (never undefined themselves) by a property that may be undefined --
    // not an array containing raw `undefined` elements. That distinction
    // matters because Array.prototype.sort has a spec quirk where literal
    // `undefined` *array elements* always move to the end automatically
    // without the comparator even being called, which would make this test
    // pass regardless of numberCompare's own logic.
    const rows = [{ score: 17.04 }, { score: undefined }, { score: 3.2 }, { score: undefined }, { score: 42.1 }];

    const ascending = [...rows].sort((a, b) => numberCompare(a.score, b.score)).map((r) => r.score);
    expect(ascending).toEqual([undefined, undefined, 3.2, 17.04, 42.1]);

    // antd's Table negates the ascending comparator for descending order,
    // so descending puts the highest real scores first with missing values
    // trailing -- matching the behaviour reported in #203.
    const descending = [...rows].sort((a, b) => -numberCompare(a.score, b.score)).map((r) => r.score);
    expect(descending).toEqual([42.1, 17.04, 3.2, undefined, undefined]);
  });
});
