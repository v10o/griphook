import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  isAllowedBrowserUrl,
  resolveBrowserTarget,
} from "../../src/main/browser/navigation";

let root: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "griphook-browser-"));
  await mkdir(join(root, "docs"));
  await writeFile(join(root, "docs", "backlog.html"), "<h1>Backlog</h1>");
  await writeFile(join(root, "README.md"), "# Readme");
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("resolveBrowserTarget", () => {
  it("passes http and https URLs through", () => {
    expect(resolveBrowserTarget("https://example.com/docs", root)).toEqual({
      url: "https://example.com/docs",
      localRoot: null,
    });
    expect(resolveBrowserTarget("http://localhost:3000", root)).toEqual({
      url: "http://localhost:3000/",
      localRoot: null,
    });
  });

  it("turns a bare host into https", () => {
    expect(resolveBrowserTarget("example.com", root)).toEqual({
      url: "https://example.com/",
      localRoot: null,
    });
    expect(resolveBrowserTarget("example.com/index.html", root)).toEqual({
      url: "https://example.com/index.html",
      localRoot: null,
    });
  });

  it("resolves project-relative and absolute files inside the root", () => {
    const relative = resolveBrowserTarget("docs/backlog.html", root);
    expect(relative.localRoot).toBe(root);
    expect(relative.url).toBe(pathToFileURL(join(root, "docs", "backlog.html")).href);

    const absolute = resolveBrowserTarget(join(root, "README.md"), root);
    expect(absolute.localRoot).toBe(root);
    expect(absolute.url).toBe(pathToFileURL(join(root, "README.md")).href);
  });

  it("accepts file URLs only inside the project", () => {
    const inside = pathToFileURL(join(root, "docs", "backlog.html")).href;
    expect(resolveBrowserTarget(inside, root).url).toBe(inside);

    const outside = pathToFileURL(join(tmpdir(), "elsewhere.html")).href;
    expect(() => resolveBrowserTarget(outside, root)).toThrow(/outside this project/u);
  });

  it("rejects paths outside the project and unsupported schemes", () => {
    expect(() => resolveBrowserTarget("../outside.md", root)).toThrow(
      /outside this project/u,
    );
    expect(() => resolveBrowserTarget("/etc/passwd", root)).toThrow(
      /outside this project/u,
    );
    expect(() => resolveBrowserTarget("javascript:alert(1)", root)).toThrow(
      /Cannot open javascript:/u,
    );
    expect(() => resolveBrowserTarget("data:text/html,hi", root)).toThrow(
      /Cannot open data:/u,
    );
  });

  it("reports missing files instead of inventing a URL", () => {
    expect(() => resolveBrowserTarget("docs/missing.html", root)).toThrow(
      /File not found/u,
    );
  });

  it("prefers an existing local file over a host-shaped name", () => {
    const target = resolveBrowserTarget("README.md", root);
    expect(target.localRoot).toBe(root);
    expect(target.url).toBe(pathToFileURL(join(root, "README.md")).href);
  });

  it("uses http for loopback addresses", () => {
    expect(resolveBrowserTarget("localhost:3000", root)).toEqual({
      url: "http://localhost:3000/",
      localRoot: null,
    });
  });
});

describe("isAllowedBrowserUrl", () => {
  it("allows http(s) and files under the local root", () => {
    expect(isAllowedBrowserUrl("https://example.com", null)).toBe(true);
    expect(
      isAllowedBrowserUrl(
        pathToFileURL(join(root, "docs", "backlog.html")).href,
        root,
      ),
    ).toBe(true);
  });

  it("denies files outside the root and non-web schemes", () => {
    expect(
      isAllowedBrowserUrl(pathToFileURL(join(tmpdir(), "elsewhere.html")).href, root),
    ).toBe(false);
    expect(isAllowedBrowserUrl("file:///etc/passwd", null)).toBe(false);
    expect(isAllowedBrowserUrl("data:text/html,hi", root)).toBe(false);
    expect(isAllowedBrowserUrl("not a url", root)).toBe(false);
  });
});
