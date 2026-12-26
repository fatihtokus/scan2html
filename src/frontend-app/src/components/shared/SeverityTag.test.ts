import { describe, expect, it } from "vitest";
import { isASeverity, isNegligible } from "./SeverityTag";

describe("isASeverity", () => {
  it.each(["critical", "high", "medium", "low", "unknown", "negligible"])(
    "%s is a recognized severity (case-insensitive)",
    (severity) => {
      expect(isASeverity(severity)).toBe(true);
      expect(isASeverity(severity.toUpperCase())).toBe(true);
    },
  );

  it.each(["all", "hasExploit", "hasFix", "hasNoFix", "", "garbage"])(
    "%s is not a recognized severity",
    (value) => {
      expect(isASeverity(value)).toBe(false);
    },
  );
});

describe("isNegligible", () => {
  it.each(["critical", "high", "medium", "low"])("%s is not negligible", (severity) => {
    expect(isNegligible(severity)).toBe(false);
  });

  it.each(["negligible", "unknown", "", "garbage"])("%s is treated as negligible", (severity) => {
    expect(isNegligible(severity)).toBe(true);
  });
});
