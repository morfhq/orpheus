import type { Copy } from "../i18n";
import { Statue } from "./Statue";
import { Title, WRAP } from "./ui";

export function Faq({ t }: { t: Copy }) {
  return (
    <section id="faq" className={`${WRAP} flex flex-col gap-8 pt-32 md:flex-row-reverse md:gap-16`}>
      <Statue name="epicurus" className="md:sticky md:top-28 md:self-start" />
      <div className="flex min-w-0 grow flex-col gap-8">
        <Title>{t.faq.title}</Title>
        <div className="border-t border-line">
          {t.faq.items.map(([question, answer], i) => (
            // Keyed by position so an open answer stays open when the language changes.
            <details key={i} className="border-b border-line">
              <summary className="py-5 text-lg font-semibold">{question}</summary>
              <p className="mb-5 max-w-[40em] leading-relaxed text-muted">{answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
