import { parse } from "acorn";

/** Maximum size of a generated app HTML file: 80 KB. */
export const MAX_HTML_BYTES = 80 * 1024;

export type CheckResult = {
  ok: boolean;
  /** The HTML after stripping any markdown fences (what should be stored/rendered). */
  html: string;
  errors: string[];
};

/** Remove a markdown code-fence wrapper around the model output, if present. */
export function stripMarkdownFences(raw: string): string {
  const text = raw.replace(/^\uFEFF/, "").trim();
  const fenced = /^```[a-zA-Z0-9_-]*[ \t]*\r?\n?([\s\S]*?)\r?\n?```$/.exec(text);
  if (!fenced) return text;
  return fenced[1].trim();
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** JavaScript MIME types (and the module type) that browsers execute inline. */
function isJavaScriptType(type: string): boolean {
  const t = type.trim().toLowerCase();
  return (
    t === "" ||
    t === "module" ||
    t === "text/javascript" ||
    t === "application/javascript" ||
    t === "text/ecmascript" ||
    t === "application/ecmascript" ||
    t === "text/jscript"
  );
}

type ScriptBlock = {
  attrs: string;
  code: string;
};

function extractScripts(html: string): { blocks: ScriptBlock[]; unclosed: boolean } {
  const blocks: ScriptBlock[] = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    blocks.push({ attrs: match[1] ?? "", code: match[2] ?? "" });
  }
  // Count opening tags that were not part of a complete script block (a
  // malformed/unclosed <script> would silently skip the parse check).
  const openings = html.match(/<script\b/gi)?.length ?? 0;
  return { blocks, unclosed: openings > blocks.length };
}

function attrValue(attrs: string, name: string): string | null {
  const re = new RegExp(
    `(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    "i",
  );
  const match = re.exec(attrs);
  if (!match) return null;
  return match[1] ?? match[2] ?? match[3] ?? "";
}

function hasAttr(attrs: string, name: string): boolean {
  const re = new RegExp(`(?:^|\\s)${name}(?:\\s*=|\\s|$)`, "i");
  return re.test(attrs);
}

/**
 * Static checks from spec section 4 step 4. Pure: no network, no DB.
 *
 * Order: strip markdown fences, check document shape, check size, scan for
 * external resources, parse every inline script with acorn. All errors are
 * collected (not just the first) so a repair turn gets the full picture.
 */
export function checkHtml(raw: string): CheckResult {
  const html = stripMarkdownFences(typeof raw === "string" ? raw : "");
  const errors: string[] = [];

  // --- Document shape -----------------------------------------------------
  const startsWithDoctype = /^<!doctype\s+html\b/i.test(html);
  const startsWithHtml = /^<html\b/i.test(html);
  if (html.trim() === "") {
    errors.push("Output is empty; expected one complete HTML document");
  } else if (!startsWithDoctype && !startsWithHtml) {
    errors.push(
      "Output must be one HTML document starting with <!doctype html> or <html>",
    );
  }

  // --- Size ---------------------------------------------------------------
  const bytes = byteLength(html);
  if (bytes >= MAX_HTML_BYTES) {
    errors.push(
      `Output is ${bytes} bytes; must be under ${MAX_HTML_BYTES} bytes (80 KB)`,
    );
  }

  // --- External resource scan --------------------------------------------
  // Scan the raw document (including script bodies and comments): the spec
  // forbids any http:// or https:// URL in src, href, url(), import, fetch,
  // XMLHttpRequest, WebSocket or EventSource. A blanket scan is deliberate:
  // an http URL in a JS comment inside a script is still rejected.
  const urlMatch = /https?:\/\//i.exec(html);
  if (urlMatch) {
    const start = Math.max(0, urlMatch.index - 30);
    const snippet = html
      .slice(start, urlMatch.index + 40)
      .replace(/\s+/g, " ")
      .trim();
    errors.push(
      `External resource not allowed: found an http(s) URL near "${snippet}"`,
    );
  }

  // Protocol-relative URLs in the same constructs (e.g. //cdn.example/x.js).
  if (/(?:\bsrc|\bhref)\s*=\s*(?:"|')?\s*\/\//i.test(html)) {
    errors.push("External resource not allowed: protocol-relative src/href");
  }
  if (/url\(\s*(?:"|')?\s*\/\//i.test(html)) {
    errors.push("External resource not allowed: protocol-relative url()");
  }
  if (
    /\bimport\s*\(\s*(?:"|')?\s*\/\//i.test(html) ||
    /\bimport\s+(?:[^;]*?\sfrom\s+)?(?:"|')\s*\/\//i.test(html) ||
    /\bfrom\s*(?:"|')?\s*\/\//i.test(html)
  ) {
    errors.push("External resource not allowed: protocol-relative import");
  }
  if (
    /\b(?:fetch|WebSocket|EventSource)\s*\(\s*(?:"|')?\s*\/\//i.test(html) ||
    /\.open\s*\(\s*["'][A-Z]+["']\s*,\s*["']\s*\/\//i.test(html)
  ) {
    errors.push("External resource not allowed: protocol-relative request");
  }

  // --- Inline scripts -----------------------------------------------------
  const { blocks, unclosed } = extractScripts(html);
  if (unclosed) {
    errors.push("Malformed HTML: a <script> tag is missing its closing </script>");
  }

  blocks.forEach((block, index) => {
    const label = `Inline script ${index + 1}`;

    // External scripts are not inline scripts and cannot load in the sandbox.
    if (hasAttr(block.attrs, "src")) {
      const src = (attrValue(block.attrs, "src") ?? "").trim();
      if (!/^data:/i.test(src)) {
        errors.push(`${label}: external script src is not allowed`);
      }
      return;
    }

    const type = attrValue(block.attrs, "type") ?? "";
    if (!isJavaScriptType(type)) return;

    const sourceType = type.trim().toLowerCase() === "module" ? "module" : "script";
    try {
      parse(block.code, { ecmaVersion: "latest", sourceType });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`${label} does not parse: ${message}`);
    }
  });

  return { ok: errors.length === 0, html, errors };
}
