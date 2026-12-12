import { useLayoutEffect, useRef } from "react";

const MAX_CAPSULES = 12;
const motionAllowed = () => !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** 이전 값은 애니메이션 동안만 겹쳐 표시하고 접근성 트리는 새 값만 읽는다. */
export function SlidingNumber({ value, order, date = false }: {
  value: string; order: number; date?: boolean;
}) {
  const current = useRef<HTMLSpanElement>(null);
  const prior = useRef<HTMLSpanElement>(null);
  const last = useRef({ value, order });
  useLayoutEffect(() => {
    const { value: old, order: oldOrder } = last.current;
    last.current = { value, order };
    const next = current.current!;
    const previous = prior.current!;
    if (old === value || !motionAllowed() || !next.animate) return;
    const sign = order > oldOrder ? 1 : -1;
    previous.textContent = old;
    const offset = (n: number) => date ? `translateX(${n * 28}%)` : `translateY(${n * 100}%)`;
    const timing = { duration: date ? 260 : 320, easing: "cubic-bezier(.22,.8,.18,1)" };
    const enter = next.animate([
      { transform: offset(sign), opacity: date ? 0 : 1 },
      { transform: offset(0), opacity: 1 },
    ], { ...timing, id: date ? "date-slide" : sign > 0 ? "count-up" : "count-down" });
    const exit = previous.animate([
      { transform: offset(0), opacity: 1 },
      { transform: offset(-sign), opacity: 0 },
    ], timing);
    exit.onfinish = () => { previous.textContent = ""; };
    return () => { enter.cancel(); exit.cancel(); previous.textContent = ""; };
  }, [value, order, date]);

  return <span className="daylo-roller">
    <span ref={prior} aria-hidden="true" />
    <span ref={current}>{value}</span>
  </span>;
}

type RailProps = { done: number; total: number; known: boolean };

/** 완료 폭은 항상 실제 비율로 계산하고 미완료 영역만 표시 가능한 칸 수로 제한한다. */
export function ElasticRail({ done, total, known }: RailProps) {
  const track = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLSpanElement>(null);
  const joining = useRef<HTMLSpanElement>(null);
  const previous = useRef({ done, total, known });
  const fraction = total ? done / total : 0;
  const remaining = total - done;
  const slots = total <= MAX_CAPSULES ? remaining : Math.ceil(MAX_CAPSULES * remaining / total);


  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = { done, total, known };
    const bar = fill.current!;
    const capsule = joining.current!;
    const rail = track.current!;
    if (!known || !before.known || !total || total !== before.total || done === before.done ||
      !motionAllowed() || !bar.animate) return;

    // 작은 완료 영역에서 큰 영역으로 이어지는 궤적을 취소 시 그대로 거꾸로 재생한다.
    const low = 100 * Math.min(before.done, done) / total;
    const high = 100 * Math.max(before.done, done) / total;
    const reverse = done < before.done;
    const timing: KeyframeAnimationOptions = {
      duration: 380, direction: reverse ? "reverse" : "normal", easing: "ease-in-out",
    };
    capsule.style.left = low + "%";
    capsule.style.width = high - low + "%";
    const tokens = getComputedStyle(rail);
    const progress = tokens.getPropertyValue("--daylo-progress").trim();
    const animations = [
      capsule.animate([
        { backgroundColor: tokens.getPropertyValue("--daylo-accent").trim(), opacity: 1 },
        { backgroundColor: progress, opacity: 1, offset: .42 },
        { backgroundColor: progress, opacity: 1, offset: .57 },
        { backgroundColor: progress, opacity: 0, offset: .72 },
        { opacity: 0 },
      ], timing),
      bar.animate([
        { width: low + "%", transform: "scaleY(1)" },
        { width: low + "%", transform: "scaleY(1)", offset: .39 },
        { width: high + "%", transform: "scaleY(1.09)", offset: .64 },
        { width: high + "%", transform: "scaleY(.965)", offset: .83 },
        { width: high + "%", transform: "scaleY(1)" },
      ], { ...timing, id: reverse ? "rail-split" : "rail-join" }),
    ];
    if (done === total) {
      animations.push(rail.animate([
        { transform: "scale(1)" }, { transform: "scale(1.026,1.12)" }, { transform: "scale(1)" },
      ], { id: "rail-complete", duration: 260, delay: 320, easing: "ease-out" }));
    }
    return () => animations.forEach(animation => animation.cancel());
  }, [done, known, total]);

  return (
    <div className="daylo-day-progress" role="progressbar" aria-label="하루 진행"
      aria-valuetext={known ? `${total}개 중 ${done}개 완료` : "진행률 미확인"}
      aria-valuemin={0} aria-valuemax={total || 1} aria-valuenow={known ? done : undefined}>
      <strong className="daylo-count" aria-hidden="true">
        {known ? <>
          {String(done).split("").map((digit, index, digits) =>
            <SlidingNumber key={digits.length - index} value={digit} order={done} />)}
          <span>/{total}</span>
        </> : "—"}
      </strong>
      <div className="daylo-rail" ref={track} aria-hidden="true">
        <span className="daylo-rail-pending" style={{ left: fraction * 100 + "%" }}>
          {Array.from({ length: slots }, (_, i) => <i key={i}/>)}
        </span>
        <span ref={joining} className="daylo-rail-joining" />
        <span ref={fill} className="daylo-rail-fill" style={{ width: fraction * 100 + "%" }} />
      </div>
    </div>
  );
}
