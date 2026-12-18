import { describe, expect, it } from "vitest";
import {
  checkHtml,
  MAX_HTML_BYTES,
  stripMarkdownFences,
} from "../lib/checks";

const VALID = `<!doctype html>
<html lang="en">
<head><title>Test</title></head>
<body><button id="b">Go</button><script>document.getElementById("b").onclick = function () { console.log("hi"); };</script></body>
</html>`;

function hasExternalError(errors: string[]): boolean {
  return errors.some((e) => /External resource/i.test(e));
}

function docOfSize(bytes: number): string {
  const prefix = "<!doctype html><html><body>";
  const suffix = "</body></html>";
  return prefix + "a".repeat(bytes - prefix.length - suffix.length) + suffix;
}

describe("stripMarkdownFences", () => {
  it("strips an html fence wrapper", () => {
    expect(stripMarkdownFences("```html\n" + VALID + "\n```")).toBe(VALID);
  });

  it("strips a bare fence wrapper and CRLF newlines", () => {
    expect(stripMarkdownFences("```\r\n<html>x</html>\r\n```")).toBe(
      "<html>x</html>",
    );
  });

  it("leaves unfenced html alone (trimmed)", () => {
    expect(stripMarkdownFences("  <html>x</html>  ")).toBe("<html>x</html>");
  });
});

describe("checkHtml: document shape and size", () => {
  it("accepts a valid document with doctype and inline script", () => {
    const result = checkHtml(VALID);
    expect(result).toEqual({ ok: true, html: VALID, errors: [] });
  });

  it("accepts <html> without a doctype and uppercase doctype", () => {
    expect(checkHtml("<html><body>hi</body></html>").ok).toBe(true);
    expect(checkHtml("<!DOCTYPE HTML><html></html>").ok).toBe(true);
  });

  it("strips fences before checking and returns the stripped html", () => {
    const result = checkHtml("```html\n" + VALID + "\n```");
    expect(result.ok).toBe(true);
    expect(result.html).toBe(VALID);
    expect(result.html).not.toContain("```");
  });

  it("rejects plain text, JSON and empty output", () => {
    for (const bad of ["", "   ", "hello world", '{"html":"<html></html>"}']) {
      const result = checkHtml(bad);
      expect(result.ok).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
    }
  });

  it("rejects output at or above 80 KB and accepts just under", () => {
    const atLimit = checkHtml(docOfSize(MAX_HTML_BYTES));
    expect(atLimit.ok).toBe(false);
    expect(atLimit.errors.some((e) => /80 KB/.test(e))).toBe(true);

    const justUnder = checkHtml(docOfSize(MAX_HTML_BYTES - 1));
    expect(justUnder.ok).toBe(true);
  });

  it("measures size in UTF-8 bytes, not characters", () => {
    const prefix = "<!doctype html><html><body>";
    const suffix = "</body></html>";
    // 4-byte emoji: 4 bytes each in UTF-8.
    const count = Math.ceil((MAX_HTML_BYTES - prefix.length - suffix.length) / 4);
    const html = prefix + "😀".repeat(count) + suffix;
    expect(html.length).toBeLessThan(MAX_HTML_BYTES);
    expect(checkHtml(html).ok).toBe(false);
  });
});

describe("checkHtml: external resource scan", () => {
  it("rejects http(s) in src, href, url(), fetch and imports", () => {
    const cases = [
      `<html><body><img src="https://example.com/a.png"></body></html>`,
      `<html><head><link href="http://example.com/a.css"></head></html>`,
      `<html><head><style>.x{background:url(https://example.com/a.png)}</style></head></html>`,
      `<html><body><script>fetch("https://api.example.com/x")</script></body></html>`,
      `<html><body><script>new XMLHttpRequest().open("GET", "https://x.test")</script></body></html>`,
      `<html><body><script>new WebSocket("https://x.test")</script></body></html>`,
      `<html><body><script>new EventSource("http://x.test/sse")</script></body></html>`,
      `<html><body><script type="module">import x from "https://cdn.test/x.js";</script></body></html>`,
    ];
    for (const html of cases) {
      const result = checkHtml(html);
      expect(result.ok, html).toBe(false);
      expect(hasExternalError(result.errors), html).toBe(true);
    }
  });

  it("rejects http in a comment inside a script", () => {
    const lineComment = checkHtml(
      `<html><body><script>// see http://example.com/docs\nconsole.log(1);</script></body></html>`,
    );
    expect(lineComment.ok).toBe(false);
    expect(hasExternalError(lineComment.errors)).toBe(true);

    const blockComment = checkHtml(
      `<html><body><script>/* https://example.com */ console.log(1);</script></body></html>`,
    );
    expect(blockComment.ok).toBe(false);
    expect(hasExternalError(blockComment.errors)).toBe(true);
  });

  it("rejects protocol-relative URLs in resource constructs", () => {
    const cases = [
      `<html><body><img src="//cdn.example.com/a.png"></body></html>`,
      `<html><head><style>.x{background:url(//cdn.example.com/a.png)}</style></head></html>`,
      `<html><body><script>fetch("//api.example.com/x")</script></body></html>`,
      `<html><body><script type="module">import x from "//cdn.example.com/x.js";</script></body></html>`,
    ];
    for (const html of cases) {
      const result = checkHtml(html);
      expect(result.ok, html).toBe(false);
      expect(hasExternalError(result.errors), html).toBe(true);
    }
  });

  it("allows data: URIs in img, CSS and scripts", () => {
    const html = `<!doctype html><html><head><style>
      .a { background-image: url(data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=); }
    </style></head><body>
      <img src="data:image/png;base64,iVBORw0KGgo=" alt="">
      <script>const logo = "data:image/gif;base64,R0lGODlhAQABAAAAACw="; console.log(logo.length);</script>
    </body></html>`;
    const result = checkHtml(html);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("rejects an external <script src> even without http", () => {
    const result = checkHtml(
      `<html><body><script src="app.js"></script></body></html>`,
    );
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => /external script/i.test(e))).toBe(true);
  });

  it("does not flag the bare word https without ://", () => {
    const result = checkHtml(
      `<html><body><script>const s = "https is a protocol"; console.log(s);</script></body></html>`,
    );
    expect(result.ok).toBe(true);
  });
});

describe("checkHtml: inline script parsing", () => {
  it("rejects a syntax error in an inline script", () => {
    const result = checkHtml(
      `<html><body><script>function broken( {</script></body></html>`,
    );
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => /does not parse/i.test(e))).toBe(true);
  });

  it("accepts a valid module script with export and top-level await", () => {
    const result = checkHtml(
      `<html><body><script type="module">export const x = 1; const y = await Promise.resolve(x); console.log(y);</script></body></html>`,
    );
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("rejects an import statement in a classic (non-module) script", () => {
    const result = checkHtml(
      `<html><body><script>import x from "./x.js";</script></body></html>`,
    );
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => /does not parse/i.test(e))).toBe(true);
  });

  it("parses every inline script, not just the first", () => {
    const result = checkHtml(
      `<html><body><script>const a = 1;</script><script>const b = ;</script></body></html>`,
    );
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => /Inline script 2/i.test(e))).toBe(true);
  });

  it("skips non-JavaScript script blocks like application/json", () => {
    const result = checkHtml(
      `<html><body><script type="application/json">{"a": 1}</script><script>console.log(1);</script></body></html>`,
    );
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("accepts an empty inline script", () => {
    expect(checkHtml("<html><body><script></script></body></html>").ok).toBe(
      true,
    );
  });

  it("flags an unclosed script tag", () => {
    const result = checkHtml(
      `<html><head><script>console.log(1)</head><body></body></html>`,
    );
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => /missing its closing/i.test(e))).toBe(
      true,
    );
  });

  it("collects multiple errors at once", () => {
    const result = checkHtml(
      `<html><body><img src="https://x.test/a.png"><script>const x = ;</script></body></html>`,
    );
    expect(result.ok).toBe(false);
    expect(hasExternalError(result.errors)).toBe(true);
    expect(result.errors.some((e) => /does not parse/i.test(e))).toBe(true);
  });

  it("checks the seed apps pass", async () => {
    const { readFile } = await import("fs/promises");
    const path = await import("path");
    for (const seed of ["snack-catcher", "focus-timer", "blank-stage"]) {
      const html = await readFile(
        path.join(process.cwd(), "seeds", `${seed}.html`),
        "utf8",
      );
      const result = checkHtml(html);
      expect(result.errors, seed).toEqual([]);
      expect(result.ok).toBe(true);
    }
  });
});
