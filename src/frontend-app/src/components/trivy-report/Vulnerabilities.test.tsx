import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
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

describe("Vulnerabilities — column search filter", () => {
  it("filters rows by typing into a column's search box", async () => {
    const data = [
      row({ key: 1, ID: "CVE-1", Library: "log4j-core" }),
      row({ key: 2, ID: "CVE-2", Library: "jackson-databind" }),
    ];
    render(<Vulnerabilities result={data} />);

    expect(screen.getByText("log4j-core")).toBeInTheDocument();
    expect(screen.getByText("jackson-databind")).toBeInTheDocument();

    // Find the "Library/Package" column header, then its filter trigger
    // button within that header cell (antd renders the search icon as a
    // button inside the <th>, with the dropdown panel mounted in a portal).
    // "Library/Package" also appears as a column-visibility checkbox label
    // (see the describe block above), so the query is scoped to the table
    // head specifically.
    const thead = document.querySelector(".ant-table-thead") as HTMLElement;
    const libraryHeader = within(thead).getByText("Library/Package").closest("th");
    expect(libraryHeader).not.toBeNull();
    const filterTrigger = within(libraryHeader as HTMLElement).getByRole("button");
    await userEvent.click(filterTrigger);

    const searchBox = await screen.findByPlaceholderText("Search Library");
    await userEvent.type(searchBox, "log4j");

    // Scoped to the dropdown panel itself: both the column header's filter
    // trigger icon and the panel's "Search" button have an accessible name
    // containing "search" (the SearchOutlined icon contributes its own
    // accessible name, "search", so the panel button's full name is "search
    // Search" rather than just "Search") -- scoping avoids matching both.
    const dropdown = searchBox.closest(".ant-table-filter-dropdown") as HTMLElement;
    expect(dropdown).not.toBeNull();
    const searchButton = within(dropdown).getByRole("button", { name: /search/i });
    await userEvent.click(searchButton);

    // Once a search is confirmed, the matched column renders through
    // react-highlight-words' Highlighter, which splits "log4j-core" across
    // multiple DOM nodes (the matched "log4j" substring is highlighted
    // separately from "-core") -- so this checks the table body's overall
    // text content rather than querying for one exact text node.
    const tbody = document.querySelector(".ant-table-tbody") as HTMLElement;
    await screen.findByText("log4j", { exact: false });
    expect(tbody.textContent).toContain("log4j-core");
    expect(tbody.textContent).not.toContain("jackson-databind");
  });
});
