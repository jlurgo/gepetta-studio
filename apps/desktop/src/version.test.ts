import { describe, expect, it } from "vitest";
import { newer } from "./version";

describe("newer", () => {
  it("compares versions number by number", () => {
    expect(newer("0.3.15", "0.3.14")).toBe(true);
    expect(newer("0.3.14", "0.3.14")).toBe(false);
    expect(newer("0.3.9", "0.3.14")).toBe(false);
    expect(newer("0.4.0", "0.3.14")).toBe(true);
    expect(newer("1.0", "0.9.9")).toBe(true);
  });
});
