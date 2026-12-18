import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Crowd Ship",
  description:
    "The audience votes on features and Fireworks Nexus ships each winning one into a live app, in seconds.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col bg-[#0b0f1c] text-white">
        {children}
      </body>
    </html>
  );
}
