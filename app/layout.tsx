import type { Metadata } from "next";
import { Anybody, Geist, IBM_Plex_Mono } from "next/font/google";
import { headers } from "next/headers";
import "./globals.css";

const anybody = Anybody({
  variable: "--font-anybody",
  weight: "variable",
  axes: ["wdth"],
  subsets: ["latin"],
});

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const ibmPlexMono = IBM_Plex_Mono({
  variable: "--font-ibm-plex-mono",
  weight: ["400", "500", "600", "700"],
  subsets: ["latin"],
});

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const host =
    requestHeaders.get("x-forwarded-host") ??
    requestHeaders.get("host") ??
    "localhost:3000";
  const protocol =
    requestHeaders.get("x-forwarded-proto") ??
    (host.startsWith("localhost") ? "http" : "https");
  const socialImage = `${protocol}://${host}/og.png`;

  return {
    title: "TokenTab — LLM API Cost Calculator",
    description:
      "Plan LLM costs, analyze real cross-provider usage locally, and find lower-cost model options across OpenAI, Anthropic, and Google.",
    icons: {
      icon: "/favicon.png",
      shortcut: "/favicon.png",
    },
    openGraph: {
      title: "TokenTab — Know the bill before the deploy",
      description:
        "Plan costs, analyze real usage locally, and compare alternatives across OpenAI, Anthropic, and Google.",
      type: "website",
      images: [{ url: socialImage, width: 1731, height: 909 }],
    },
    twitter: {
      card: "summary_large_image",
      title: "TokenTab — Know the bill before the deploy",
      description:
        "Plan costs, analyze real usage locally, and compare alternatives across OpenAI, Anthropic, and Google.",
      images: [socialImage],
    },
  };
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        className={`${anybody.variable} ${geistSans.variable} ${ibmPlexMono.variable} antialiased`}
      >
        {children}
      </body>
    </html>
  );
}
