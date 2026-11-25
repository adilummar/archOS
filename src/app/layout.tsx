import type { Metadata } from "next";
import { Poppins, JetBrains_Mono } from "next/font/google";
import "../styles/globals.css";

const poppins = Poppins({
  variable: "--font-sans",
  subsets: ["latin"],
  weight: ["300", "400", "500", "600"],
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Arch OS",
  description: "Architectural Practice OS — Dark Obsidian Workspace",
};

import { SyncTabs } from "@/components/shared/SyncTabs";
import QueryProvider from "@/components/providers/QueryProvider";

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${poppins.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col font-sans">
        <QueryProvider>
          {children}
          <SyncTabs />
        </QueryProvider>
      </body>
    </html>
  );
}
