import { describe, expect, it } from "vitest";
import type { ExternalSession } from "../lib/ipc";
import { projectOf, sessionsIn } from "./external";

const session = (id: string, cwd: string) => ({ id, cwd }) as ExternalSession;

describe("sessions outside Orpheus", () => {
  it("belong to the longest project root that holds their folder", () => {
    const projects = ["/code/app", "/code/app/packages/web"];
    expect(projectOf("/code/app", projects)).toBe("/code/app");
    expect(projectOf("/code/app/src", projects)).toBe("/code/app");
    expect(projectOf("/code/app/packages/web/src", projects)).toBe("/code/app/packages/web");
    expect(projectOf("/code/apple", projects)).toBeUndefined();
    expect(projectOf("C:\\code\\app\\src", ["C:\\code\\app"])).toBe("C:\\code\\app");
  });

  it("are listed under one project only", () => {
    const all = [session("a", "/r/x"), session("b", "/r/sub/y"), session("c", "/elsewhere")];
    expect(sessionsIn(all, ["/r", "/r/sub"], "/r").map((s) => s.id)).toEqual(["a"]);
    expect(sessionsIn(all, ["/r", "/r/sub"], "/r/sub").map((s) => s.id)).toEqual(["b"]);
  });
});
