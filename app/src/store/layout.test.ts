import { describe, expect, it } from "vitest";
import { DEFAULT_LAYOUT, parseLayout } from "./layout";

describe("layout", () => {
  it("starts with More closed, short cards and Idle left to the width", () => {
    expect(parseLayout(null)).toEqual(DEFAULT_LAYOUT);
    expect(DEFAULT_LAYOUT).toEqual({ idle: null, density: "compact", more: false, sessions: true });
  });

  it("keeps what was stored and drops what is unusable", () => {
    expect(parseLayout('{"idle":true,"density":"comfortable","more":true}')).toEqual({ idle: true, density: "comfortable", more: true, sessions: true });
    expect(parseLayout('{"idle":"yes","density":3}')).toEqual(DEFAULT_LAYOUT);
    expect(parseLayout("null")).toEqual(DEFAULT_LAYOUT);
    expect(parseLayout("{")).toEqual(DEFAULT_LAYOUT);
  });
});
