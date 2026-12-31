import "~/globals.css";
import { Inter } from "next/font/google";
import { Logo } from "./Logo";

const inter = Inter({
  subsets: ["latin"],
  display: "swap",
});

// The frame of the public node and space pages. Their image policy allows only
// inline data images, so the logo must stay an inline SVG.
export const PublicPageShell = ({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement => (
  <div className={`${inter.className} min-h-screen bg-slate-50 antialiased`}>
    <header className="border-b border-slate-200 bg-white px-4 py-2.5">
      <Logo />
    </header>
    {children}
  </div>
);
