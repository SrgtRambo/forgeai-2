import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Image } from "../image";
import "../page.css";

export function SiteFrame({ children }: { children: ReactNode }) {
  return (
    <div className="dp">
      <header className="dp-bar">
        <Link to="/" hash="top" className="dp-brand">
          <Image src="/generated-assets/company-logo.png" alt="" width={36} height={36} priority />
          <span>Demo Pantry</span>
        </Link>
        <nav aria-label="Sections">
          <Link to="/" hash="preview">Preview</Link>
          <Link to="/" hash="packs">Packs</Link>
          <Link to="/" hash="how">How it works</Link>
          <Link to="/" hash="request">Request</Link>
          <Link to="/import-guide">Import guide</Link>
        </nav>
      </header>
      {children}
      <footer className="dp-foot">
        <span className="dp-brand"><Image src="/generated-assets/company-logo.png" alt="" width={28} height={28} /> Demo Pantry</span>
        <span>Fictional, ready-to-import sample data for sales demos.</span>
      </footer>
    </div>
  );
}
