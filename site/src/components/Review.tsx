import review from "../../../docs/images/review.png";
import type { Copy } from "../i18n";
import { Section, TEXT } from "./ui";

export function Review({ t }: { t: Copy }) {
  const { title, text, alt } = t.review;
  return (
    <Section
      id="review"
      title={title}
      intro={text.map((paragraph, i) => (
        <p key={i} className={TEXT}>
          {paragraph}
        </p>
      ))}
      statue="athena"
      side="right"
      peek={186}
    >
      <img src={review} alt={alt} width={2560} height={1520} loading="lazy" className="relative h-auto w-full rounded-md border border-line" />
    </Section>
  );
}
