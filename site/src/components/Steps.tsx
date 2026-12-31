import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useState } from "react";
import type { Copy } from "../i18n";
import { useScroll } from "../motion";
import { light, Statue } from "./Statue";
import { Rich, Title, WRAP } from "./ui";

/** With room, it stays on screen while the scroll goes through the steps. */
export function Steps({ t }: { t: Copy }) {
  const { title, items } = t.steps;
  // Null: all of them are lit.
  const [active, setActive] = useState<number | null>(null);
  const ref = useScroll<HTMLDivElement>((root, roomy) => {
    const list = root.querySelector("ol")!;
    const go = (progress: number) => {
      setActive(Math.min(items.length - 1, Math.floor(progress * items.length)));
      if (roomy) light(root, 0.4 + progress * 0.6);
    };
    // Before the steps begin, the statue only gets a part of its light.
    ScrollTrigger.create({
      trigger: root,
      start: "top bottom",
      end: roomy ? "center center" : () => `top+=${root.querySelector<HTMLElement>(".statue")!.offsetHeight * 0.9} bottom`,
      onUpdate: ({ progress }) => light(root, progress * (roomy ? 0.4 : 1)),
    });
    gsap.fromTo(
      root.querySelector(".progress"),
      { scaleY: 0 },
      {
        scaleY: 1,
        ease: "none",
        scrollTrigger: roomy
          ? { trigger: root, start: "center center", end: "+=1400", pin: true, scrub: true, onUpdate: ({ progress }) => go(progress) }
          : { trigger: list, start: "top 60%", end: "bottom 60%", scrub: true, onUpdate: ({ progress }) => go(progress) },
      },
    );
    setActive(0);
    return () => {
      setActive(null);
      light(root, 1);
      gsap.set(root.querySelector(".progress"), { clearProps: "all" });
    };
  });

  return (
    <section id="flow" className={`${WRAP} pt-32`}>
      <div ref={ref} className="flex flex-col gap-8 md:flex-row md:items-center md:gap-20">
        <Statue name="heracles" manual />
        <div className="flex min-w-0 grow flex-col gap-10">
          <Title>{title}</Title>
          <ol className="relative flex flex-col gap-8 pl-7">
            <span aria-hidden="true" className="absolute inset-y-1 left-0 w-0.5 bg-line" />
            <span aria-hidden="true" className="progress absolute inset-y-1 left-0 w-0.5 origin-top bg-text" />
            {items.map(([name, text], i) => (
              <li key={i} aria-current={active === i ? "step" : undefined} className={`flex flex-col gap-1.5 transition-opacity duration-300 ${active === null || i <= active ? "" : "opacity-40"}`}>
                <h3 className="text-[22px] font-semibold tracking-[-0.015em]">{name}</h3>
                <p className="max-w-[34em] leading-relaxed text-muted">
                  <Rich>{text}</Rich>
                </p>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
