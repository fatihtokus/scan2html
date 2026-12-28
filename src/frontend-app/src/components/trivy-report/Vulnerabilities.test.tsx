import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import Vulnerabilities from "./Vulnerabilities";
import { NormalizedResultForDataTable } from "../../types";

afterEach(cleanup);

function row(overrides: Partial<NormalizedResultForDataTable>): NormalizedResultForDataTable {
  return {
    key: Math.random(),
    Target: "target",
    ID: "CVE-0000-0000",
    Library: "lib",
    Vulnerability: "CVE-0000-0000",
    Severity: "HIGH",
    ...overrides,
  } as NormalizedResultForDataTable;
}

describe("Vulnerabilities — deduplication toggle", () => {
  it("collapses a duplicate CVE ID by default, and shows it again once deduplication is turned off", async () => {
    const data = [
      row({ key: 1, ID: "CVE-1", Library: "lib-a" }),
      row({ key: 2, ID: "CVE-1", Library: "lib-b" }), // same ID as above, different package
      row({ key: 3, ID: "CVE-2", Library: "lib-c" }),
    ];

    render(<Vulnerabilities result={data} />);

    // Deduplication is on by default: lib-b is the second occurrence of
    // CVE-1 and gets collapsed away.
    expect(await screen.findByText("lib-a")).toBeInTheDocument();
    expect(screen.queryByText("lib-b")).not.toBeInTheDocument();
    expect(screen.getByText("lib-c")).toBeInTheDocument();

    const dedupCheckbox = screen.getByRole("checkbox", { name: /Enable Deduplication/i });
    await userEvent.click(dedupCheckbox);

    // With deduplication off, all three rows (including the duplicate ID)
    // should be visible -- this is the exact behaviour pinned by
    // removeDuplicateResults' test in utils/index.test.ts, now verified at
    // the component level too.
    expect(await screen.findByText("lib-b")).toBeInTheDocument();
    expect(screen.getByText("lib-a")).toBeInTheDocument();
    expect(screen.getByText("lib-c")).toBeInTheDocument();
  });
});

describe("Vulnerabilities — column visibility", () => {
  it("hides a column from the table when its checkbox is unchecked", async () => {
    const data = [row({ key: 1 })];
    render(<Vulnerabilities result={data} />);

    const thead = document.querySelector(".ant-table-thead");
    expect(thead).not.toBeNull();
    expect(thead!.textContent).toContain("Severity");

    const severityCheckbox = screen.getByRole("checkbox", { name: "Severity" });
    expect(severityCheckbox).toBeChecked();
    await userEvent.click(severityCheckbox);

    expect(severityCheckbox).not.toBeChecked();
    expect(document.querySelector(".ant-table-thead")!.textContent).not.toContain("Severity");
  });
});

// A component-level test driving antd's real filter-dropdown portal (click
// the filter icon -> wait for the portal -> type -> click Search -> assert
// on highlighted text) was tried here and failed twice in CI
// (TestingLibraryElementError, unable to find the post-filter text) despite
// passing reliably locally and surviving a generous async-timeout bump --
// i.e. genuinely flaky under CI's jsdom+antd rendering, not just slow. The
// actual filtering predicate (what decides whether a row matches the search
// term) is `filterDropdown` in utils/index.tsx, and it's covered directly
// and deterministically by `describe("filterDropdown", ...)` in
// utils/index.test.ts instead -- see testing-roadmap.md §5 for the decision.
