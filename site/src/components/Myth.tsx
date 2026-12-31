import gsap from "gsap";
import type { Copy } from "../i18n";
import { useScroll } from "../motion";
import { Statue } from "./Statue";
import { Rich, WRAP } from "./ui";

/** Where the name comes from. Orpheus stands on the line of the footer. */
export function Myth({ t }: { t: Copy }) {
  const ref = useScroll<HTMLParagraphElement>((root) => {
    // Ends with the section: below it there is only the footer, so the page may not scroll much further.
    gsap.fromTo(root.children, { opacity: 0.2 }, { opacity: 1, ease: "none", stagger: 0.5, scrollTrigger: { trigger: root, start: "top 85%", endTrigger: root.closest("section"), end: "bottom bottom", scrub: true } });
  });
  return (
    <section id="myth" className={`${WRAP} flex flex-col-reverse items-center gap-10 pt-32 md:flex-row md:gap-16`}>
      <Statue name="orpheus" className="wide md:self-end" />
      <div className="flex w-full min-w-0 flex-col gap-4 md:pb-10">
        <h2 className="text-[17px] font-semibold text-muted">{t.myth.title}</h2>
        <p ref={ref} className="text-[clamp(22px,2.4vw,28px)] leading-[1.35] font-medium tracking-[-0.015em]">
          {/* The marks of <Rich> stay whole; the rest goes word by word. */}
          {t.myth.text.split(/(\*[^*]+\*\S*|\s+)/).filter(Boolean).map((word, i) => (
            <span key={i}>
              <Rich>{word}</Rich>
            </span>
          ))}
        </p>
      </div>
    </section>
  );
}
