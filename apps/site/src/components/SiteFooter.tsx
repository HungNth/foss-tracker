import { BrandLogo } from "@foss-tracker/ui/BrandLogo";
import { GALLERY_URL, ISSUES_URL, REPO_URL } from "../data/siteContent";

interface SiteFooterProps {
  onNavigate: (hash: string) => void;
}

export function SiteFooter({ onNavigate }: SiteFooterProps) {
  return (
    <footer className="border-t border-line bg-side py-10">
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="flex items-center gap-2.5">
          <BrandLogo size={24} />
          <div>
            <p className="text-[14px] font-semibold text-ink">FOSS Tracker</p>
            <p className="text-[12px] text-muted">Self-hosted GitHub release, commit &amp; gist monitor</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-ink-2">
          <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="hover:text-ink">
            GitHub
          </a>
          <a href={ISSUES_URL} target="_blank" rel="noopener noreferrer" className="hover:text-ink">
            Issues
          </a>
          <a href={GALLERY_URL} target="_blank" rel="noopener noreferrer" className="hover:text-ink">
            Screenshot Gallery
          </a>
          <a
            href="#docs"
            onClick={(e) => {
              e.preventDefault();
              onNavigate("#docs");
            }}
            className="hover:text-ink"
          >
            Docs
          </a>
          <a
            href={`${REPO_URL}/blob/main/GLOSSARY.md`}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-ink"
          >
            Glossary
          </a>
        </div>
      </div>
    </footer>
  );
}
