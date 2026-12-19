import type { Metadata, Viewport } from "next";
import {
  Instrument_Serif,
  Inter_Tight,
  JetBrains_Mono,
} from "next/font/google";
import MotionProvider from "@/components/MotionProvider";
import "./globals.css";

const instrument = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
  variable: "--font-instrument",
  display: "swap",
});

const interTight = Inter_Tight({
  subsets: ["latin"],
  variable: "--font-inter-tight",
  display: "swap",
});

const jetbrains = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Crowd Ship — The audience votes. Nexus ships.",
  description:
    "A live broadcast control room for software. The audience suggests and votes, and Fireworks Nexus ships the winning feature into a live app in seconds.",
};

export const viewport: Viewport = {
  themeColor: "#07070a",
  colorScheme: "dark",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${instrument.variable} ${interTight.variable} ${jetbrains.variable} h-full antialiased`}
    >
      <body className="relative flex min-h-full flex-col bg-bg text-ink">
        <div aria-hidden className="bg-grid pointer-events-none fixed inset-0 -z-10" />
        <div aria-hidden className="scanlines pointer-events-none fixed inset-0 -z-10" />
        <div aria-hidden className="grain pointer-events-none fixed inset-0 z-40" />
        <MotionProvider>{children}</MotionProvider>
      </body>
    </html>
  );
}
