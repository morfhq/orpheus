import type { Copy } from "../i18n";
import { ReviewDemo } from "./ReviewDemo";
import { Section, TEXT } from "./ui";

export function Review({ t }: { t: Copy }) {
  const { title, text } = t.review;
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
      <ReviewDemo t={t} />
    </Section>
  );
}
