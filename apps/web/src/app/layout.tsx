import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Unbounded } from "next/font/google";
import { Footer } from "@/components/Footer";
import { Header } from "@/components/Header";
import { RateProvider } from "@/components/RateProvider";
import { ToastProvider } from "@/components/Toasts";
import { SITE_NAME, SITE_TAGLINE } from "@/lib/config";
import { getRate } from "@/lib/rate";

import "./globals.css";

// The naira sign lives in the latin-ext subset. Geist has no naira sign at all, so money is never set in it.
const unbounded = Unbounded({
  subsets: ["latin", "latin-ext"],
  weight: ["700", "800"],
  variable: "--font-unbounded",
  display: "swap",
});
const geist = Geist({ subsets: ["latin"], variable: "--font-geist-sans", display: "swap" });
const geistMono = Geist_Mono({
  subsets: ["latin", "latin-ext"],
  variable: "--font-geist-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: `${SITE_NAME}: proof first, money after`, template: `%s | ${SITE_NAME}` },
  description: SITE_TAGLINE,
  openGraph: {
    title: `${SITE_NAME}: proof first, money after`,
    description: SITE_TAGLINE,
    siteName: SITE_NAME,
    type: "website",
  },
};

export const viewport: Viewport = { themeColor: "#0e1524" };

export const revalidate = 30;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const rate = await getRate();

  return (
    <html lang="en-NG" className={`${unbounded.variable} ${geist.variable} ${geistMono.variable}`}>
      <body className="flex min-h-dvh flex-col">
        <ToastProvider>
          <RateProvider initial={rate}>
            <Header />
            <main className="flex-1">{children}</main>
            <Footer />
          </RateProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
