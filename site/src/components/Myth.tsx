import type { Copy } from "../i18n";
import { Reveal } from "./Reveal";
import { Statue } from "./Statue";
import { Title, WRAP } from "./ui";

/** Where the name comes from. Orpheus stands on the line of the footer. */
export function Myth({ t }: { t: Copy }) {
  const { myth } = t;
  return (
    <section id="myth" className={`${WRAP} flex flex-col-reverse items-center gap-10 pt-28 md:flex-row md:gap-16`}>
      <Statue name="orpheus" className="md:self-end" />
      <Reveal className="flex w-full min-w-0 flex-col gap-4 md:pb-10">
        <p className="font-mono text-xs tracking-[0.16em] text-faint uppercase">{myth.eyebrow}</p>
        <Title lines={myth.title} />
        <p className="max-w-[34em] text-[17px] leading-relaxed text-muted">{myth.text}</p>
      </Reveal>
    </section>
  );
}
