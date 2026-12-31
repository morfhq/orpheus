import logo from "../../../design/sprites/logo-lit.svg";
import { Footer } from "../components/Footer";
import { LangSwitch } from "../components/LangSwitch";
import { Statue } from "../components/Statue";
import { Button, WRAP } from "../components/ui";
import { copies, type Copy, type Lang, paths } from "../i18n";
import { GUIDE_SOURCE, REPO } from "../links";
import { type Content, content } from "./content";
import { GUIDE_INDEX, GUIDE_PAGES, type GuidePage, guidePath } from "./pages";

function Header({ t, lang, page }: { t: Copy; lang: Lang; page: GuidePage }) {
  return (
    <header className="sticky top-0 z-50 border-b border-line bg-bg">
      <div className="mx-auto flex w-full max-w-[1120px] items-center gap-x-2 px-6 py-2.5">
        <a href={paths[lang]} className="flex min-h-11 items-center gap-3">
          <img src={logo} alt="" width={30} height={32} className="h-8 w-[30px] [image-rendering:pixelated]" />
          <span className="text-[22px] font-bold tracking-[-0.03em] max-[26rem]:sr-only">orpheus</span>
        </a>
        <a href={guidePath(lang)} className="mr-auto ml-3 flex min-h-11 items-center text-[15px] text-muted hover:text-text">
          {t.nav.guide}
        </a>
        <LangSwitch label={t.nav.lang} lang={lang} hrefs={{ en: guidePath("en", page), pt: guidePath("pt", page) }} />
        <Button href={REPO} variant="secondary" className="max-sm:hidden">
          GitHub
        </Button>
        <Button href={`${paths[lang]}#install`} className="max-[26rem]:px-3">
          {t.nav.install}
        </Button>
      </div>
    </header>
  );
}

/** The pages of the guide, with the headings of the one on screen. */
function Pages({ lang, page, headings }: { lang: Lang; page: GuidePage; headings: Content["headings"] }) {
  return (
    <ul className="text-[15px]">
      {[GUIDE_INDEX, ...GUIDE_PAGES].map((other) => (
        <li key={other.slug.en}>
          <a href={guidePath(lang, other)} aria-current={other === page ? "page" : undefined} className="block py-1.5 text-muted hover:text-text aria-[current]:font-semibold aria-[current]:text-text">
            {other.name[lang]}
          </a>
          {other === page && headings.length > 1 && (
            <ul className="mb-2 border-l border-line2 pl-4 text-sm">
              {headings.map(({ id, title }) => (
                <li key={id}>
                  <a href={`#${id}`} className="block py-1 text-faint hover:text-text">
                    {title}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}

function Step({ lang, page, label, className }: { lang: Lang; page: GuidePage; label: string; className?: string }) {
  return (
    <a href={guidePath(lang, page)} className={`group flex flex-col gap-1 ${className}`}>
      <span className="text-sm text-faint">{label}</span>
      <span className="font-semibold group-hover:underline group-hover:underline-offset-4">{page.name[lang]}</span>
    </a>
  );
}

/** A page of the user guide. It is only prerendered: no script runs on it. */
export function Guide({ lang, page }: { lang: Lang; page: GuidePage }) {
  const t = copies[lang];
  const { html, headings } = content(page, lang);
  const index = page === GUIDE_INDEX;
  const at = GUIDE_PAGES.indexOf(page);
  const [previous, next] = [at === 0 ? GUIDE_INDEX : GUIDE_PAGES[at - 1], GUIDE_PAGES[at + 1]];
  return (
    <>
      <Header t={t} lang={lang} page={page} />
      <div className={`${WRAP} flex flex-col gap-x-16 pb-32 lg:flex-row`}>
        <details className="border-b border-line lg:hidden">
          <summary className="py-4 text-[15px] font-semibold">{t.guide.pages}</summary>
          <nav aria-label={t.guide.pages} className="pb-5">
            <Pages lang={lang} page={page} headings={headings} />
          </nav>
        </details>
        <nav aria-label={t.guide.pages} className="sticky top-[65px] max-h-[calc(100vh-65px)] w-56 flex-none self-start overflow-y-auto py-14 max-lg:hidden">
          <Pages lang={lang} page={page} headings={headings} />
        </nav>
        <main className="min-w-0 max-w-[44rem] grow pt-12 lg:pt-14">
          {index ? (
            <div className="flex flex-col gap-10 border-b border-line md:flex-row-reverse md:items-end md:justify-between">
              <Statue name="athena" peek={190} />
              <div className="flex flex-col gap-5 pb-10">
                <h1 className="text-[clamp(32px,4vw,46px)] leading-[1.08] font-bold tracking-[-0.03em] text-balance">{t.footer.guide}</h1>
                <p className="text-[17px] leading-relaxed text-muted">{t.guide.intro}</p>
              </div>
            </div>
          ) : (
            <h1 className="text-[clamp(30px,4vw,42px)] leading-[1.1] font-bold tracking-[-0.03em] text-balance">{page.title[lang]}</h1>
          )}
          {index && (
            <ul>
              {GUIDE_PAGES.map((other) => (
                <li key={other.slug.en} className="border-b border-line py-5">
                  <h2 className="text-lg font-semibold">
                    <a href={guidePath(lang, other)} className="hover:underline hover:underline-offset-4">
                      {other.title[lang]}
                    </a>
                  </h2>
                  <p className="mt-1 leading-relaxed text-muted">{other.description[lang]}</p>
                </li>
              ))}
            </ul>
          )}
          {index && <h2 className="pt-16 text-[26px] font-bold tracking-[-0.02em]">{t.guide.features}</h2>}
          <div className="prose" dangerouslySetInnerHTML={{ __html: html }} />
          {!index && (
            <nav aria-label={t.guide.more} className="mt-16 flex justify-between gap-8 border-t border-line pt-6">
              <Step lang={lang} page={previous} label={t.guide.previous} />
              {next && <Step lang={lang} page={next} label={t.guide.next} className="text-right" />}
            </nav>
          )}
          <p className="pt-10 text-sm">
            <a href={GUIDE_SOURCE[lang]} target="_blank" rel="noreferrer" className="text-faint hover:text-text">
              {t.guide.edit}
            </a>
          </p>
        </main>
      </div>
      <Footer t={t} lang={lang} home={paths[lang]} />
    </>
  );
}
