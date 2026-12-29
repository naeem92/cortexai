import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { cookies } from "next/headers";
import { Sidebar } from "@/components/sidebar";
import { USER_COOKIE } from "@/lib/session";
import { SIDEBAR_COOKIE } from "@/lib/sidebar";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

export const metadata: Metadata = {
  title: "DocsBrain",
  description: "Private knowledge assistant: ask your documents, get cited answers",
};

export const viewport: Viewport = { themeColor: "#262626" };

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Read here so the sidebar's saved collapsed state is in the server HTML, not applied after hydration.
  const jar = await cookies();
  const sidebarCollapsed = jar.get(SIDEBAR_COOKIE)?.value === "collapsed";
  const user = jar.get(USER_COOKIE)?.value ?? null; // for the sidebar's first paint; the backend decides access
  return (
    <html lang="en" className={inter.variable}>
      <body className="flex h-dvh flex-col overflow-hidden lg:flex-row">
        <Sidebar initialCollapsed={sidebarCollapsed} initialUser={user} />
        <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
      </body>
    </html>
  );
}
