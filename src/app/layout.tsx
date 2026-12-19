import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
  display: "swap",
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "DashTracker | Personal Life OS",
    template: "%s | DashTracker",
  },

  description:
    "DashTracker is your personal productivity dashboard to manage tasks, habits, goals, projects, finances, and daily life.",

  applicationName: "DashTracker",

  // Apple home-screen application configuration
  appleWebApp: {
    capable: true,
    title: "DashTracker",
    statusBarStyle: "black-translucent",
  },

  // Prevent automatic telephone number detection
  formatDetection: {
    telephone: false,
  },

  // Preserve existing search engine privacy settings
  robots: {
    index: false,
    follow: false,
  },
};

// Mobile viewport and application appearance
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#09090b",
  colorScheme: "dark",
};

export default function RootLayout({
  children,
}: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} dark h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="flex min-h-full flex-col font-sans">
        {children}
      </body>
    </html>
  );
}
