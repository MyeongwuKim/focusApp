type Flight = {
  clone: HTMLElement;
  source: HTMLElement;
  target: HTMLElement;
  checkbox: HTMLElement | null;
  dx: number;
  dy: number;
  delay: number;
  duration?: number;
};

/** 원문을 행 위치로 옮기며 제목과 교차하고 체크박스를 드러낸다. 취소는 호출 화면이 담당한다. */
export function animateFlowFlight({ clone, source, target, checkbox, dx, dy, delay, duration = 360 }: Flight) {
  const animations: Animation[] = [];
  const timing = { duration, delay, fill: "both" } as const;
  const flight = { ...timing, easing: "cubic-bezier(.24,.72,.18,1)" };
  // 로그인 프리뷰는 복제 레이어 없이 원문과 실제 행을 서로 반대 기준점에서 이동시킨다.
  const preview = clone === source;
  if (preview) {
    animations.push(target.animate([
      { transform: `translate(${-dx}px,${-dy}px)` },
      { transform: "translate(0,0)" },
    ], flight));
  }
  animations.push(clone.animate([
    { transform: "translate(0,0)" },
    { transform: `translate(${dx}px,${dy}px)` },
  ], flight));
  animations.push(source.animate([
    { opacity: 1 }, { opacity: 1, offset: preview ? .32 : .26 },
    { opacity: 0, offset: preview ? .46 : .64 }, { opacity: 0 },
  ], timing));
  animations.push(target.animate([
    { opacity: 0 }, { opacity: 0, offset: preview ? .46 : .30 },
    { opacity: 1, offset: preview ? .62 : .72 }, { opacity: 1 },
  ], timing));
  if (checkbox) {
    animations.push(checkbox.animate([
      { opacity: 0, transform: "scale(.65)" },
      { opacity: 1, transform: "scale(1.06)", offset: .72 },
      { opacity: 1, transform: "scale(1)" },
    ], { duration: duration * 155 / 360, delay: delay + duration * 265 / 360, fill: "both", easing: "ease-out" }));
  }
  return animations;
}
