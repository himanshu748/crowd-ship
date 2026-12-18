import { describe, expect, it } from "vitest";
import {
  injectSandbox,
  SANDBOX_CSP,
  SANDBOX_MESSAGE_SOURCE,
} from "../lib/sandbox";

describe("injectSandbox", () => {
  it("injects the CSP meta tag and reporter first in <head>", () => {
    const html = `<!doctype html><html><head><title>x</title></head><body><script>1</script></body></html>`;
    const out = injectSandbox(html);

    const headIndex = out.indexOf("<head>");
    const cspIndex = out.indexOf('http-equiv="Content-Security-Policy"');
    const reporterIndex = out.indexOf("unhandledrejection");
    const titleIndex = out.indexOf("<title>");

    expect(cspIndex).toBeGreaterThan(headIndex);
    expect(reporterIndex).toBeGreaterThan(cspIndex);
    expect(reporterIndex).toBeLessThan(titleIndex);
    expect(out).toContain(`content="${SANDBOX_CSP}"`);
    expect(out).toContain(SANDBOX_MESSAGE_SOURCE);
  });

  it("handles <head> with attributes", () => {
    const html = `<html><head lang="en" data-x="1"><meta charset="utf-8"></head><body></body></html>`;
    const out = injectSandbox(html);
    const headOpenEnd = out.indexOf('data-x="1">') + 'data-x="1">'.length;
    expect(out.slice(headOpenEnd, headOpenEnd + 5)).toBe("<meta");
    expect(out.indexOf("Content-Security-Policy")).toBeGreaterThan(headOpenEnd);
    expect(out.indexOf("Content-Security-Policy")).toBeLessThan(
      out.indexOf('charset="utf-8"'),
    );
  });

  it("creates a <head> when <html> has none", () => {
    const html = `<html lang="en"><body><p>hi</p></body></html>`;
    const out = injectSandbox(html);
    expect(out).toContain(`<head><meta http-equiv="Content-Security-Policy"`);
    expect(out.indexOf("<head>")).toBeLessThan(out.indexOf("<body>"));
  });

  it("prepends when there is no <html> or <head>", () => {
    const html = `<p>fragment</p>`;
    const out = injectSandbox(html);
    expect(out.startsWith(`<meta http-equiv="Content-Security-Policy"`)).toBe(
      true,
    );
    expect(out.endsWith(html)).toBe(true);
  });

  it("reporter listens for error and unhandledrejection and posts to parent", () => {
    const out = injectSandbox("<html><head></head><body></body></html>");
    expect(out).toContain('addEventListener("error"');
    expect(out).toContain('addEventListener("unhandledrejection"');
    expect(out).toContain("parent.postMessage");
    expect(out).toContain('type:"error"');
  });

  it("uses the exact CSP from the spec", () => {
    expect(SANDBOX_CSP).toBe(
      "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:",
    );
  });

  it("leaves original content intact", () => {
    const html = `<!doctype html><html><head><title>App</title></head><body><h1>Hello</h1><script>console.log("hi")</script></body></html>`;
    const out = injectSandbox(html);
    expect(out).toContain("<title>App</title>");
    expect(out).toContain("<h1>Hello</h1>");
    expect(out).toContain('<script>console.log("hi")</script>');
  });
});
