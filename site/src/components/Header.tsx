import { useEffect, useState } from "react";
import logo from "../../../design/sprites/logo-lit.svg";
import { type Copy, type Lang, paths, tags } from "../i18n";
import { REPO } from "../links";
import { OsIcon } from "./OsIcon";
import { usePlatform } from "../release";
import type { Download } from "../useDownload";
import { Button } from "./ui";

const LANGS: [Lang, string][] = [
  ["en", "EN"],
  ["pt", "PT"],
];

function LangSwitch({ label, lang, setLang, className }: { label: string; lang: Lang; setLang: (lang: Lang) => void; className: string }) {
  return (
    <div role="group" aria-label={label} className={`flex rounded-md border border-line p-0.5 text-[13px] ${className}`}>
      {LANGS.map(([id, name]) => (
        // A link, so that search engines find the other page. A plain click changes the language in place.
        <a
          key={id}
          href={paths[id]}
          hrefLang={tags[id]}
          aria-current={lang === id ? "true" : undefined}
          onClick={(event) => {
            if (event.ctrlKey || event.metaKey || event.shiftKey) return;
            event.preventDefault();
            setLang(id);
          }}
          className="flex min-h-10 min-w-10 items-center justify-center rounded text-faint aria-current:bg-s3 aria-current:text-text"
        >
          {name}
        </a>
      ))}
    </div>
  );
}

export function Header({ t, lang, setLang, download }: { t: Copy; lang: Lang; setLang: (lang: Lang) => void; download: Download }) {
  const platform = usePlatform();
  const [scrolled, setScrolled] = useState(false);
  const [current, setCurrent] = useState("");
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const wide = matchMedia("(min-width: 48rem)");
    const close = () => setOpen(false);
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    wide.addEventListener("change", close);
    return () => {
      window.removeEventListener("keydown", onKey);
      wide.removeEventListener("change", close);
    };
  }, [open]);

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 24);
      // The last of these whose top passed a third of the screen. "install" has a
      // button instead of a link, so nothing is underlined there.
      const passed = ["board", "review", "teams", "install", "faq"].filter((id) => document.getElementById(id)!.getBoundingClientRect().top < window.innerHeight / 3);
      setCurrent(`#${passed.at(-1) ?? ""}`);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const links = [
    ["#board", t.nav.board],
    ["#review", t.nav.review],
    ["#teams", t.nav.teams],
    ["#faq", t.nav.faq],
  ];
  return (
    <header className={`sticky top-0 z-50 border-b transition-colors duration-200 ${open || scrolled ? "border-line bg-bg" : "border-transparent"}`}>
      <div className="mx-auto flex w-full max-w-[1120px] flex-wrap items-center gap-x-2 px-6 py-2.5">
        <a href="#top" onClick={() => setOpen(false)} className="mr-auto flex min-h-11 items-center gap-3">
          <img src={logo} alt="" className="h-8 w-[30px] [image-rendering:pixelated]" />
          <span className="text-[22px] font-bold tracking-[-0.03em] max-[23rem]:sr-only">orpheus</span>
        </a>
        <nav
          id="menu"
          className={`order-last w-full flex-col pt-2 text-[15px] md:order-none md:mr-auto md:flex md:w-auto md:flex-row md:gap-6 md:pt-0 ${open ? "flex" : "hidden"}`}
        >
          {links.map(([href, label]) => (
            <a
              key={href}
              href={href}
              onClick={() => setOpen(false)}
              aria-current={current === href ? "true" : undefined}
              className="relative flex min-h-11 items-center border-t border-line text-muted after:absolute after:inset-x-0 after:bottom-1 after:h-px after:scale-x-0 after:bg-text after:transition-transform hover:text-text aria-current:text-text md:border-0 md:hover:after:scale-x-100 md:aria-current:after:scale-x-100"
            >
              {label}
            </a>
          ))}
          <a href={REPO} target="_blank" rel="noreferrer" className="flex min-h-11 items-center border-t border-line text-muted sm:hidden">
            GitHub
          </a>
          <LangSwitch label={t.nav.lang} lang={lang} setLang={setLang} className="self-start sm:hidden" />
        </nav>
        <LangSwitch label={t.nav.lang} lang={lang} setLang={setLang} className="max-sm:hidden" />
        <Button href={REPO} variant="secondary" className="max-sm:hidden">
          GitHub
        </Button>
        <Button href={platform.mobile ? "#install" : download.href(download.os)} className="gap-2 max-[23rem]:px-3">
          {!platform.mobile && <OsIcon os={download.os} className="size-[17px] max-sm:hidden" />}
          {t.nav.install}
        </Button>
        <button
          type="button"
          aria-label={t.nav.menu}
          aria-expanded={open}
          aria-controls="menu"
          onClick={() => setOpen(!open)}
          className="flex size-11 items-center justify-center rounded-md border border-line md:hidden"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5 fill-none stroke-current stroke-2 [stroke-linecap:round]">
            <path d={open ? "M6 6l12 12M18 6 6 18" : "M4 7h16M4 12h16M4 17h16"} />
          </svg>
        </button>
      </div>
    </header>
  );
}
