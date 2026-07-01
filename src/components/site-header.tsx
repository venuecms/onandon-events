import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

export function SiteHeader() {
  return (
    <header className="border-b border-black/10 dark:border-white/10">
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-5">
        <Link href="/" className="font-semibold tracking-tight">
          VENUE
          <span className="text-muted-foreground">.events</span>
        </Link>
        <nav className="flex items-center gap-3 text-sm">
          <Link href="/" className="text-muted-foreground hover:text-foreground">
            Listings
          </Link>
          <Link href="/about" className="text-muted-foreground hover:text-foreground">
            About
          </Link>
          <Link href="/submit" className={buttonVariants({ size: "sm" })}>
            Submit event
          </Link>
        </nav>
      </div>
    </header>
  );
}
