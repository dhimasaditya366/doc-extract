import type { Metadata } from "next";
import Link from "next/link";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Document → validated JSON — extraction demo",
  description: "Upload an invoice, delivery note or purchase order (photo or PDF) and get schema-validated JSON with consistency checks. Next.js + Gemini vision.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col bg-stone-50 text-stone-900">
        <header className="border-b border-stone-200 bg-white">
          <nav className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3 text-sm">
            <Link href="/" className="font-semibold tracking-tight">
              Doc&nbsp;Extract
            </Link>
            <div className="flex gap-4 text-stone-600">
              <Link href="/" className="hover:text-stone-900">Extract</Link>
              <Link href="/stats" className="hover:text-stone-900">Stats</Link>
            </div>
          </nav>
        </header>
        <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">{children}</main>
        <footer className="mx-auto w-full max-w-5xl px-4 py-6 text-xs text-stone-500">
          Demo. Uploaded files are processed in memory and not stored; only metadata (type, size, tokens, latency) is logged.
          Don&apos;t upload documents with sensitive data. Sample documents are fictional.
        </footer>
      </body>
    </html>
  );
}
