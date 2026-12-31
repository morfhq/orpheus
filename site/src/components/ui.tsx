import type { AnchorHTMLAttributes, ReactNode } from "react";
import { Statue, type StatueName } from "./Statue";

export const WRAP = "mx-auto w-full max-w-[1120px] px-6";

/** Renders `code`, **bold** and *your turn* marks of the copy. */
export function Rich({ children }: { children: string }) {
  return children.split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/).map((part, i) => {
    if (part.startsWith("`"))
      return (
        <code key={i} className="font-mono text-[0.92em] text-text">
          {part.slice(1, -1)}
        </code>
      );
    if (part.startsWith("**")) return <b key={i}>{part.slice(2, -2)}</b>;
    if (part.startsWith("*"))
      return (
        <span key={i} className="whitespace-nowrap text-turn">
          {part.slice(1, -1)}
        </span>
      );
    return part;
  });
}

export function Title({ children }: { children: string }) {
  return <h2 className="text-[clamp(30px,4vw,46px)] leading-[1.08] font-bold tracking-[-0.03em] text-balance">{children}</h2>;
}

export const TEXT = "max-w-[34em] text-[17px] leading-relaxed text-muted";

/**
 * A section with its heading beside a statue, which stands on `children`.
 * `intro` goes under the title. On phones the statue goes above it.
 */
export function Section({ id, title, intro, statue, side, peek, children }: { id: string; title: string; intro: ReactNode; statue: StatueName; side: "left" | "right"; peek: number; children: ReactNode }) {
  return (
    <section id={id} className={`${WRAP} pt-32`}>
      <div className={`flex flex-col gap-8 md:items-end md:gap-16 ${side === "left" ? "md:flex-row" : "md:flex-row-reverse"}`}>
        <Statue name={statue} peek={peek} />
        <div className="flex min-w-0 grow flex-col gap-5 pb-10">
          <Title>{title}</Title>
          {intro}
        </div>
      </div>
      {children}
    </section>
  );
}

const variants = {
  primary: "bg-text text-bg hover:bg-white",
  secondary: "border border-line2 bg-s1 text-text hover:bg-s3",
};

export function Button({ variant = "primary", className = "", ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { variant?: keyof typeof variants }) {
  // A file downloads without leaving the page: a new tab would open empty.
  const external = props.href?.startsWith("http") && !props.href.includes("/releases/download/");
  return (
    <a
      {...props}
      {...(external && { target: "_blank", rel: "noreferrer" })}
      className={`inline-flex min-h-11 items-center justify-center rounded-md px-5 text-[15px] font-semibold ${variants[variant]} ${className}`}
    />
  );
}
