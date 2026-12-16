import type { Metadata } from "next";
import { headers } from "next/headers";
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

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Reading the request makes every page render per request, which is how Next puts this request's CSP nonce on its scripts
  // (SEC-03). A prerendered page would carry no nonce and its scripts would be blocked.
  await headers();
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
