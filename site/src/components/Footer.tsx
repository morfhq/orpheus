import { ScrollTrigger } from "gsap/ScrollTrigger";
import type { CSSProperties } from "react";
import sleeping from "../../../design/sprites/filo-sleeping.svg";
import name from "../assets/footer/name.png";
import small from "../assets/footer/name-small.png";
import type { Copy, Lang } from "../i18n";
import { CONTRIBUTING, GUIDE, REPO } from "../links";
import { useScroll } from "../motion";
import { RELEASES, type Release } from "../release";
import { Dots } from "./Dots";
import { light } from "./Statue";
import { WRAP } from "./ui";

/** The large name, which sinks into the end of the page. Filo sleeps on the lyre, whose pixels are `unit` dots. */
function Name({ src, width, height, unit, mascot, className }: { src: string; width: number; height: number; unit: number; mascot: string; className: string }) {
  const ref = useScroll<HTMLDivElement>((root) => {
    const lit = ({ progress }: { progress: number }) => light(root, progress);
    ScrollTrigger.create({ trigger: root, start: "top bottom", end: "bottom bottom", onUpdate: lit, onRefresh: lit });
    return () => light(root, 1);
  });
  return (
    <div ref={ref} className={`name relative mx-auto w-fit ${className}`} style={{ "--unit": unit } as CSSProperties}>
      <div className="statue wide" style={{ "--w": width, "--h": height, "--peek": height } as CSSProperties}>
        <Dots src={src} width={width} height={height} lazy />
      </div>
      <img src={sleeping} alt={mascot} className="sleeper [image-rendering:pixelated]" />
    </div>
  );
}

export function Footer({ t, lang, release }: { t: Copy; lang: Lang; release: Release | null | undefined }) {
  const { footer, nav } = t;
  const columns: [title: string, links: [name: string, href: string][]][] = [
    [
      footer.product,
      [
        [nav.board, "#board"],
        [nav.review, "#review"],
        [nav.teams, "#teams"],
        [nav.install, "#install"],
      ],
    ],
    [
      footer.resources,
      [
        [footer.guide, GUIDE[lang]],
        [t.faq.title, "#faq"],
        [footer.news, RELEASES],
        ["Roadmap", `${REPO}/blob/main/ROADMAP.md`],
      ],
    ],
    [
      footer.project,
      [
        ["GitHub", REPO],
        [footer.report, `${REPO}/issues/new`],
        [footer.contribute, CONTRIBUTING[lang]],
      ],
    ],
    [footer.legal, [[footer.license, `${REPO}/blob/main/LICENSE`]]],
  ];
  return (
    <footer className="overflow-hidden border-t border-line">
      <div className={`${WRAP} pt-20 text-[15px]`}>
        <div className="grid grid-cols-2 gap-x-6 gap-y-12 md:grid-cols-4">
          {columns.map(([title, links]) => (
            <nav key={title} aria-label={title}>
              <h2 className="pb-2 text-faint">{title}</h2>
              <ul>
                {links.map(([label, href]) => (
                  <li key={label}>
                    <a href={href} {...(href.startsWith("#") ? {} : { target: "_blank", rel: "noreferrer" })} className="inline-block py-1.5 font-medium hover:underline hover:underline-offset-4">
                      {label}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 pt-16 text-faint">
          <p>
            © 2026 Morf
            <span aria-hidden="true" className="mx-2.5 inline-block h-3 w-px bg-line2" />
            {footer.brands}
          </p>
          {release && (
            <a href={RELEASES} target="_blank" rel="noreferrer" className="flex items-center gap-2.5 text-done">
              <span className="size-2 rounded-full bg-done ring-3 ring-done/20" />
              {release.version} {footer.available}
            </a>
          )}
        </div>
      </div>
      <Name src={name} width={536} height={112} unit={8} mascot={footer.mascot} className="mt-24 max-lg:hidden" />
      <Name src={small} width={312} height={70} unit={5} mascot={footer.mascot} className="mt-20 lg:hidden" />
    </footer>
  );
}
