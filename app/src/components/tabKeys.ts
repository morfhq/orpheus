import type { KeyboardEvent } from "react";

/** Arrow keys activate tabs without including adjacent actions such as Close. */
export function tabKeys(event: KeyboardEvent<HTMLElement>) {
  const list = event.currentTarget;
  const tabs = Array.from(list.querySelectorAll<HTMLButtonElement>('button[role="tab"]:not(:disabled)'));
  const index = tabs.indexOf(event.target as HTMLButtonElement);
  if (index < 0 || event.altKey || event.ctrlKey || event.metaKey) return;
  const vertical = list.getAttribute("aria-orientation") === "vertical";
  let next: number;
  switch (event.key) {
    case "Home": next = 0; break;
    case "End": next = tabs.length - 1; break;
    case vertical ? "ArrowDown" : "ArrowRight": next = (index + 1) % tabs.length; break;
    case vertical ? "ArrowUp" : "ArrowLeft": next = (index + tabs.length - 1) % tabs.length; break;
    default: return;
  }
  event.preventDefault();
  event.stopPropagation();
  tabs[next].focus();
  tabs[next].click();
}
