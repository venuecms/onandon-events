import type { Metadata } from "next";
import "./globals.css";
import { SiteHeader } from "@/components/site-header";
import { DM_Sans } from "next/font/google";
import { cn } from "@/lib/utils";

const dmSans = DM_Sans({subsets:['latin'],variable:'--font-sans'});

export const metadata: Metadata = {
  title: "VENUE.events — live event listings from AT Proto",
  description:
    "Discover live music events published to the AT Protocol by venues. Filter by genre, city, and venue.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={cn("h-full antialiased", "font-sans", dmSans.variable)}>
      <body className="min-h-full flex flex-col bg-background text-foreground">
        <SiteHeader />
        <main className="flex-1">{children}</main>
        <footer className="border-t border-black/10 dark:border-white/10">
          <div className="mx-auto w-full max-w-6xl px-6 py-6 text-xs text-muted-foreground">
            Powered by AT Protocol.
          </div>
        </footer>
      </body>
    </html>
  );
}
