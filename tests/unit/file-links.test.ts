import { describe, expect, it } from "vitest";
import { fileReferenceFromCode } from "../../src/renderer/file-links";

describe("fileReferenceFromCode", () => {
  it("recognises relative paths with a known extension", () => {
    expect(fileReferenceFromCode("docs/backlog.html")).toEqual({
      file: "docs/backlog.html",
      line: null,
    });
    expect(fileReferenceFromCode("src/main/index.ts")).toEqual({
      file: "src/main/index.ts",
      line: null,
    });
  });

  it("strips line and column suffixes", () => {
    expect(fileReferenceFromCode("src/main/index.ts:42")).toEqual({
      file: "src/main/index.ts",
      line: 42,
    });
    expect(fileReferenceFromCode("src/main/index.ts:42:7")).toEqual({
      file: "src/main/index.ts",
      line: 42,
    });
  });

  it("recognises extension-less project files", () => {
    expect(fileReferenceFromCode("Makefile")).toEqual({ file: "Makefile", line: null });
    expect(fileReferenceFromCode(".gitignore")).toEqual({
      file: ".gitignore",
      line: null,
    });
  });

  it("ignores prose, commands, identifiers, and URLs", () => {
    for (const token of [
      "pnpm test",
      "read_config_file()",
      "Array.prototype",
      "https://example.com/docs/backlog.html",
      "localhost:3000",
      "foo",
      "docs/backlog",
      "src//main.ts",
      "../outside.ts",
    ]) {
      expect(fileReferenceFromCode(token), token).toBeNull();
    }
  });

  it("ignores absolute and Windows paths", () => {
    expect(fileReferenceFromCode("/home/user/a.ts")).toBeNull();
    expect(fileReferenceFromCode("~/a.ts")).toBeNull();
    expect(fileReferenceFromCode("C:\\repo\\a.ts")).toBeNull();
    expect(fileReferenceFromCode("C:/repo/a.ts")).toBeNull();
  });
});
