import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "RELAY AI | Workflow Intelligence",
    template: "%s | RELAY AI",
  },
  description:
    "Turn natural-language instructions into structured, validated, and human-approved workflows.",
  applicationName: "RELAY AI",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className="h-full antialiased"
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
