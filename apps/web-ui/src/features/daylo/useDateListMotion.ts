import { useLayoutEffect, type RefObject } from "react";
import "./dateListMotion.css";

/** 월을 열 때 보이는 행만 순차적으로 표시하고 이후에는 스크롤 경계의 행만 갱신한다. */
export function useDateListMotion(list: RefObject<HTMLDivElement | null>, monthKey: string) {
  useLayoutEffect(() => {
    const root = list.current;
    if (!root || !window.IntersectionObserver) return;
    const rows = root.querySelectorAll<HTMLButtonElement>(":scope > button");
    let initial = true;
    const observer = new IntersectionObserver(entries => {
      let index = 0;
      for (const entry of entries) {
        const row = entry.target as HTMLButtonElement;
        const visible = entry.intersectionRatio >= .5;
        if (initial && visible) {
          row.style.setProperty("--row-delay", Math.min(index++, 7) * 32 + "ms");
          row.dataset.arrival = "true";
        } else {
          delete row.dataset.arrival;
        }
        row.dataset.edge = visible ? "center" : "edge";
      }
      initial = false;
    }, { root, threshold: [0, .5] });
    rows.forEach(row => observer.observe(row));
    return () => observer.disconnect();
  }, [list, monthKey]);
}
