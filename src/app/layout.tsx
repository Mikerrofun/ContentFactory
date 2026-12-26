import type { Metadata, Viewport } from "next";
import { Inter, Spectral } from "next/font/google";
import { ContourTransitionProvider } from "@/shared/components/ContourTransition";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin", "cyrillic"],
});

const spectral = Spectral({
  variable: "--font-spectral",
  subsets: ["latin", "cyrillic"],
  weight: ["400", "500", "600", "700"],
  style: ["normal", "italic"],
});

export const metadata: Metadata = {
  title: { default: "ContentFactory", template: "%s · ContentFactory" },
  description: "ContentFactory — редакционный конвейер: User Studio и Dev Workbench",
};

export const viewport: Viewport = {
  themeColor: "#f4f3ee",
};

// Тема применяется до первой отрисовки, чтобы выбранная «тёмная» не мигала светлой.
const THEME_INIT_SCRIPT = `(function(){try{var t=window.localStorage.getItem("cf.theme");if(t==="dark"){document.documentElement.setAttribute("data-theme","dark");var m=document.querySelector('meta[name="theme-color"]');if(m){m.setAttribute("content","#111412");}}}catch(e){}})();`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="ru"
      suppressHydrationWarning
      className={`${inter.variable} ${spectral.variable} h-full bg-background antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <ContourTransitionProvider>{children}</ContourTransitionProvider>
      </body>
    </html>
  );
}
