import gsap from "gsap";
import { pictures } from "../assets/features";
import type { Copy } from "../i18n";
import { useScroll } from "../motion";
import { Title, WRAP } from "./ui";

export function Features({ t }: { t: Copy }) {
  const ref = useScroll<HTMLDListElement>((root) => {
    // Each line is drawn as it comes up.
    for (const line of root.querySelectorAll(".rule"))
      gsap.fromTo(line, { scaleX: 0 }, { scaleX: 1, ease: "none", scrollTrigger: { trigger: line, start: "top 95%", end: "top 60%", scrub: true } });
  });
  return (
    <section id="more" className={`${WRAP} flex flex-col gap-10 pt-32 md:flex-row md:gap-16`}>
      <div className="md:sticky md:top-28 md:w-64 md:flex-none md:self-start">
        <Title>{t.features.title}</Title>
      </div>
      <dl ref={ref} className="grow">
        {t.features.items.map(([name, text], i) => (
          <div key={name} className="relative grid grid-cols-[60px_1fr] items-center gap-x-6 py-6 lg:grid-cols-[80px_1fr] lg:gap-x-8">
            <span aria-hidden="true" className="rule absolute inset-x-0 top-0 h-px origin-left bg-line2" />
            <img src={pictures[i]} alt="" width={40} height={40} loading="lazy" className="size-15 [image-rendering:pixelated] lg:size-20" />
            <div>
              <dt className="text-[17px] font-semibold">{name}</dt>
              <dd className="mt-1 leading-relaxed text-muted">{text}</dd>
            </div>
          </div>
        ))}
      </dl>
    </section>
  );
}
