import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useState } from "react";
import artemis from "../../../design/sprites/avatars/artemis.svg";
import type { Copy } from "../i18n";
import { useScroll } from "../motion";

// The scroll plays it, step by step: from which one each thing happens.
const WRITE = 4;
const SAVE = 16;
const SEND = 21;
const FIX = 27;
const READY = 32;
const MERGE = 37;
const STEPS = 41;

const FILE = "src/print.css";
const BRANCH = "issue-12-print-layout";

function Button({ children, white, pressed, className = "" }: { children: string; white?: boolean; pressed?: boolean; className?: string }) {
  const look = white ? "bg-text text-bg" : "border border-line2 bg-s2";
  return <span className={`inline-flex min-h-8 items-center rounded px-3 text-[13px] font-medium whitespace-nowrap transition-transform duration-150 ${look} ${pressed ? "scale-95 outline-2 outline-offset-2 outline-text" : ""} ${className}`}>{children}</span>;
}

/** A task under review: a comment on the diff goes to the agent, which fixes it before the merge. */
export function ReviewDemo({ t }: { t: Copy }) {
  const { demo, alt } = t.review;
  // The whole story, for who doesn't get the animation.
  const [step, setStep] = useState(STEPS - 1);
  const ref = useScroll<HTMLDivElement>((root, roomy) => {
    const go = ({ progress }: { progress: number }) => setStep(Math.min(STEPS - 1, Math.floor(progress * STEPS)));
    ScrollTrigger.create({
      trigger: root,
      ...(roomy ? { start: "center center+=30", end: "+=1700", pin: true } : { start: "top 65%", end: "top 10%" }),
      onUpdate: go,
      onRefresh: go,
    });
    return () => setStep(STEPS - 1);
  });

  const working = step >= SEND && step < READY;
  const merged = step >= MERGE;
  const fixed = step >= FIX;
  const typed = demo.comment.slice(0, Math.ceil((demo.comment.length * (step - WRITE)) / (SAVE - WRITE - 3)));
  const lines: [old: string, now: string, sign: string, code: string][] = [
    ["1", "1", " ", "@media print {"],
    ["2", "", "-", "  .recipe {"],
    ["3", "", "-", "    width: 960px;"],
    ["", "2", "+", fixed ? "  nav, .comments, .actions {" : "  nav, .comments {"],
    ["", "3", "+", "    display: none;"],
    ["", "4", "+", "  }"],
    ["", "5", "+", "  .recipe {"],
    ["", "6", "+", "    width: auto;"],
    ["4", "7", " ", "  }"],
    ["5", "8", " ", "}"],
  ];
  const added = lines.filter(([, , sign]) => sign === "+").length;

  return (
    // The height never changes, so that nothing below moves while it plays.
    <div ref={ref} className="relative">
      <div role="img" aria-label={alt} className="overflow-hidden rounded-md border border-line bg-s1">
        <div className="flex h-16 items-center gap-3 border-b border-line px-4">
          <img src={artemis} alt="" className="size-8 flex-none [image-rendering:pixelated]" />
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold">{t.board.artemis.title}</p>
            <p className="truncate font-mono text-xs text-faint">artemis · recipe-box · {BRANCH}</p>
          </div>
          <span className={`flex items-center gap-2 text-[13px] ${working ? "text-text" : "text-done"}`}>
            {working ? <span className="spinner" /> : <span className="size-2 rounded-full bg-done" />}
            {working ? t.board.columns.work : t.board.columns.done}
          </span>
        </div>
        <div className="flex flex-col-reverse md:grid md:h-[440px] md:grid-cols-[2fr_3fr]">
          <div className="flex h-52 flex-col justify-end gap-2.5 overflow-hidden border-line bg-sunken p-4 font-mono text-xs leading-relaxed text-code max-md:border-t md:h-auto md:justify-start md:border-r">
            <p>&gt; {t.board.artemis.title}</p>
            <p className="text-faint">Edit {FILE}</p>
            <p className="text-done">12 tests passed</p>
            <p>{demo.first}</p>
            {step >= SEND && (
              <p className="border-l-2 border-line2 pl-3">
                {FILE}:2
                <br />
                {demo.comment}
              </p>
            )}
            {fixed && <p className="text-faint">Edit {FILE}</p>}
            {step >= READY && (
              <>
                <p className="text-done">12 tests passed</p>
                <p>{demo.fixed}</p>
              </>
            )}
            <p aria-hidden="true">
              &gt; <span className="inline-block h-3.5 w-2 translate-y-0.5 bg-code" />
            </p>
          </div>
          <div className="relative flex h-[440px] min-w-0 flex-col md:h-auto">
            <div className={`flex h-13 flex-none items-center gap-2 border-b border-line px-4 ${working ? "" : "bg-done/10"}`}>
              <span className="mr-auto truncate text-sm font-semibold">{working ? "Comments sent to the agent." : merged ? "Merged into main." : "Ready for review."}</span>
              {!working && !merged && (
                <>
                  <Button className="max-lg:hidden">Open pull request</Button>
                  <Button white pressed={step >= MERGE - 2}>
                    Approve and merge
                  </Button>
                </>
              )}
            </div>
            <p className="flex h-10 flex-none items-center gap-3 px-4 font-mono text-xs text-faint">
              {FILE} <span className="text-done">+{added}</span> <span className="text-gone">-2</span>
            </p>
            <div className="font-mono text-xs leading-6 whitespace-pre">
              {lines.map(([old, now, sign, code], i) => {
                const target = i === 3;
                const look = sign === "+" ? "bg-done/10 text-done" : sign === "-" ? "bg-gone/10 text-gone" : "text-code";
                return (
                  <div key={i}>
                    <div className={`flex ${look} ${target && ((step >= WRITE - 2 && step < SEND) || (fixed && step < READY + 2)) ? "outline-1 -outline-offset-1 outline-current" : ""}`}>
                      <span className="w-9 flex-none pr-2 text-right text-faint">{old}</span>
                      <span className="w-9 flex-none pr-3 text-right text-faint">{now}</span>
                      <span className="w-4 flex-none">{sign}</span>
                      {code}
                    </div>
                    {target && step >= WRITE && step < SEND && (
                      <div className="mx-4 my-2 rounded border border-line2 bg-s2 px-3 py-2.5 font-sans text-sm leading-normal whitespace-normal">
                        {step < SAVE ? (
                          <>
                            {typed}
                            <span className="ml-0.5 inline-block h-4 w-px translate-y-0.5 bg-text" />
                          </>
                        ) : (
                          demo.comment
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {step >= SAVE && step < SEND && (
              <div className="absolute inset-x-0 bottom-0 flex h-13 items-center border-t border-line bg-s1 px-4 text-sm">
                <span className="mr-auto font-semibold">1 comment</span>
                <Button white pressed={step >= SEND - 2}>
                  Send to agent
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
      <p className="pt-4 text-[13px] text-faint">{demo.note}</p>
    </div>
  );
}
