import type { Metadata, Viewport } from "next";
import { Inter, Spectral } from "next/font/google";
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
  title: "ContentFactory · Pipeline Run",
  description: "Живой стрим шагов пайплайна генерации и проверки текстов (SSE)",
};

export const viewport: Viewport = {
  themeColor: "#f4f3ee",
};

// Тема применяется до первой отрисовки, чтобы выбранная «белая» не мигала тёплой.
const THEME_INIT_SCRIPT = `(function(){try{var t=window.localStorage.getItem("cf.theme");if(t==="white"){document.documentElement.setAttribute("data-theme","white");var m=document.querySelector('meta[name="theme-color"]');if(m){m.setAttribute("content","#ffffff");}}}catch(e){}})();`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="ru"
      suppressHydrationWarning
      className={`${inter.variable} ${spectral.variable} h-full bg-background antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        {children}
      </body>
    </html>
  );
}
