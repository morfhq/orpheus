import { type Lang, tags } from "../i18n";

const LANGS: [Lang, string][] = [
  ["en", "EN"],
  ["pt", "PT"],
];

/** Links, so that search engines find the other page. With `setLang`, a plain click changes the language in place. */
export function LangSwitch({ label, lang, hrefs, setLang, className = "" }: { label: string; lang: Lang; hrefs: Record<Lang, string>; setLang?: (lang: Lang) => void; className?: string }) {
  return (
    <div role="group" aria-label={label} className={`flex rounded-md border border-line p-0.5 text-[13px] ${className}`}>
      {LANGS.map(([id, name]) => (
        <a
          key={id}
          href={hrefs[id]}
          hrefLang={tags[id]}
          aria-current={lang === id ? "true" : undefined}
          onClick={(event) => {
            if (!setLang || event.ctrlKey || event.metaKey || event.shiftKey) return;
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
