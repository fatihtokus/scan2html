import { describe, expect, it } from "vitest";
import { NormalizedResultForDataTable, SummaryByCriticalities } from "./index";

describe("SummaryByCriticalities.addSeverity", () => {
  it("counts exact uppercase severity strings", () => {
    const s = new SummaryByCriticalities();
    s.addSeverity("CRITICAL");
    s.addSeverity("HIGH");
    s.addSeverity("HIGH");
    expect(s).toMatchObject({ Critical: 1, High: 2, Medium: 0, Low: 0, Undefined: 0 });
  });

  it("does NOT count lower- or mixed-case severity strings", () => {
    // addSeverity does an exact `Severity === "CRITICAL"` match with no
    // .toLowerCase() normalisation -- unlike SeverityToolbar.tsx and
    // SeverityTag.tsx, which both lowercase before comparing. This test
    // pins down the current (likely unintended) behaviour: a differently
    // cased severity is silently dropped from the count rather than
    // normalised or rejected. See testing-roadmap.md §3 (P0).
    const s = new SummaryByCriticalities();
    s.addSeverity("critical");
    s.addSeverity("Critical");
    expect(s.Critical).toBe(0);
    expect(s.isEmpty()).toBe(true);
  });

  it("isEmpty/isNotEmpty reflect whether any bucket was incremented", () => {
    const s = new SummaryByCriticalities();
    expect(s.isEmpty()).toBe(true);
    expect(s.isNotEmpty()).toBe(false);
    s.addSeverity("LOW");
    expect(s.isEmpty()).toBe(false);
    expect(s.isNotEmpty()).toBe(true);
  });

  it("an unrecognized severity string increments nothing (not even Undefined, unless it is literally 'UNDEFINED')", () => {
    const s = new SummaryByCriticalities();
    s.addSeverity("WHATEVER");
    expect(s.isEmpty()).toBe(true);
  });
});

describe("NormalizedResultForDataTable", () => {
  function target(kind: string) {
    return new NormalizedResultForDataTable(1, "target", "type", kind, "default");
  }

  it("treats RBAC-related kinds as an RBAC assessment", () => {
    for (const kind of ["Role", "RoleBinding", "ClusterRole", "ClusterRoleBinding", "ServiceAccount"]) {
      expect(target(kind).isRBACAssessment()).toBe(true);
      expect(target(kind).isNotRBACAssessment()).toBe(false);
    }
  });

  it("treats everything else as an infrastructure assessment", () => {
    for (const kind of ["Pod", "Deployment", "ConfigMap", "Service", ""]) {
      expect(target(kind).isRBACAssessment()).toBe(false);
      expect(target(kind).isNotRBACAssessment()).toBe(true);
    }
  });

  it("isNotEmptyForK8sSummary is true once any of the three summaries has an entry", () => {
    const t = target("Pod");
    expect(t.isNotEmptyForK8sSummary()).toBe(false);
    t.VulnerabilitiesSummary!.addSeverity("HIGH");
    expect(t.isNotEmptyForK8sSummary()).toBe(true);
  });
});
