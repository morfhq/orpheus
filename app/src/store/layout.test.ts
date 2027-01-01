import { describe, expect, it } from "vitest";
import { DEFAULT_LAYOUT, parseLayout } from "./layout";

describe("layout", () => {
  it("starts with More closed, short cards and Idle left to the width", () => {
    expect(parseLayout(null)).toEqual(DEFAULT_LAYOUT);
    expect(DEFAULT_LAYOUT).toEqual({ idle: null, railCollapsed: false, density: "compact", more: false, sessions: true });
  });

  it("keeps what was stored and drops what is unusable", () => {
    expect(parseLayout('{"idle":true,"density":"comfortable","more":true}')).toEqual({ idle: true, railCollapsed: false, density: "comfortable", more: true, sessions: true });
    expect(parseLayout('{"idle":"yes","density":3}')).toEqual(DEFAULT_LAYOUT);
    expect(parseLayout('{"railCollapsed":true}').railCollapsed).toBe(true);
    expect(parseLayout('{"railCollapsed":1}').railCollapsed).toBe(false);
    expect(parseLayout("null")).toEqual(DEFAULT_LAYOUT);
    expect(parseLayout("{")).toEqual(DEFAULT_LAYOUT);
  });
});
