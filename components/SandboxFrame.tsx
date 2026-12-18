"use client";

import { injectSandbox } from "@/lib/sandbox";

export default function SandboxFrame({
  html,
  title,
  className = "",
}: {
  html: string;
  title: string;
  className?: string;
}) {
  return (
    <iframe
      sandbox="allow-scripts"
      srcDoc={injectSandbox(html)}
      title={title}
      className={className}
    />
  );
}
