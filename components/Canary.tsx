"use client";

import { useEffect, useRef } from "react";
import { injectSandbox, SANDBOX_MESSAGE_SOURCE } from "@/lib/sandbox";

/** How long a candidate runs in the hidden iframe before it is considered clean. */
export const CANARY_DURATION_MS = 2500;

/**
 * Runs a candidate build in a hidden sandboxed iframe for 2.5 s and collects
 * errors posted by the injected reporter (window.onerror / unhandledrejection).
 * Calls onResult once with the deduplicated error list (empty = clean).
 */
export default function Canary({
  html,
  runId,
  onResult,
}: {
  html: string;
  runId: string | number;
  onResult: (errors: string[]) => void;
}) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const onResultRef = useRef(onResult);

  useEffect(() => {
    onResultRef.current = onResult;
  }, [onResult]);

  useEffect(() => {
    const errors: string[] = [];
    const seen = new Set<string>();

    const onMessage = (event: MessageEvent) => {
      const frame = iframeRef.current;
      if (!frame || event.source !== frame.contentWindow) return;
      const data = event.data as
        | { source?: unknown; type?: unknown; message?: unknown }
        | null;
      if (!data || data.source !== SANDBOX_MESSAGE_SOURCE) return;
      if (data.type !== "error") return;
      const message =
        typeof data.message === "string" && data.message.trim()
          ? data.message.trim()
          : "Script error";
      if (seen.has(message)) return;
      seen.add(message);
      errors.push(message);
    };

    window.addEventListener("message", onMessage);
    const timer = window.setTimeout(() => {
      window.removeEventListener("message", onMessage);
      onResultRef.current(errors.slice(0, 10));
    }, CANARY_DURATION_MS);

    return () => {
      window.removeEventListener("message", onMessage);
      window.clearTimeout(timer);
    };
  }, [html, runId]);

  return (
    <iframe
      ref={iframeRef}
      sandbox="allow-scripts"
      srcDoc={injectSandbox(html)}
      title="Hidden canary check"
      aria-hidden="true"
      tabIndex={-1}
      style={{
        position: "fixed",
        left: "-9999px",
        top: 0,
        width: "1px",
        height: "1px",
        border: 0,
        opacity: 0,
        pointerEvents: "none",
      }}
    />
  );
}
