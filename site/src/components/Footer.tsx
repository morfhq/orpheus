import sleeping from "../../../design/sprites/filo-sleeping.svg";
import type { Copy, Lang } from "../i18n";
import { GUIDE, REPO } from "../links";
import { WRAP } from "./ui";

export function Footer({ t, lang }: { t: Copy; lang: Lang }) {
  const link = "inline-flex min-h-11 items-center text-muted hover:text-text";
  return (
    <footer className="border-t border-line">
      <div className={`${WRAP} flex flex-wrap items-end gap-x-8 gap-y-6 py-10 text-[14px] text-faint`}>
        <img src={sleeping} alt={t.footer.mascot} className="h-[63px] w-[69px] [image-rendering:pixelated]" />
        <p className="min-w-60 flex-1 leading-relaxed">
          © 2026 Nathan Ferreira. {t.footer.license}.
          <br />
          {t.footer.brands}
        </p>
        <nav className="flex gap-6">
          <a href={GUIDE[lang]} target="_blank" rel="noreferrer" className={link}>
            {t.footer.guide}
          </a>
          <a href={REPO} target="_blank" rel="noreferrer" className={link}>
            GitHub
          </a>
        </nav>
      </div>
    </footer>
  );
}
