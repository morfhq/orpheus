import { describe, expect, it } from "vitest";
import { folderOf, projectOf } from "./external";

describe("sessions outside Orpheus", () => {
  it("belong to the longest project root that holds their folder", () => {
    const projects = ["/code/app", "/code/app/packages/web"];
    expect(projectOf("/code/app", projects)).toBe("/code/app");
    expect(projectOf("/code/app/src", projects)).toBe("/code/app");
    expect(projectOf("/code/app/packages/web/src", projects)).toBe("/code/app/packages/web");
    expect(projectOf("/code/apple", projects)).toBeUndefined();
    expect(projectOf("C:\\code\\app\\src", ["C:\\code\\app"])).toBe("C:\\code\\app");
  });

  it("say the folder they are in", () => {
    expect(folderOf("/code/app")).toBe("app");
    expect(folderOf("C:\\code\\app\\")).toBe("app");
    expect(folderOf("/")).toBe("/");
  });
});
