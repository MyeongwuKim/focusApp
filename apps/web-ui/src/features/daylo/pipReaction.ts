import { create } from "zustand";
import { getAuthSessionGeneration } from "../../api/authSession";

type Reaction = { date: string; generation: number; kind: "organized" | "goodnight" };
const useReaction = create<Reaction | null>(() => null);

/** Flow로 홈이 다시 마운트되어도 같은 날짜와 로그인 세대에만 짧은 표정을 전달한다. */
export function reactWithPip(date: string, kind: Reaction["kind"]) {
  const reaction = { date, kind, generation: getAuthSessionGeneration() };
  useReaction.setState(reaction, true);
  const clear = () => {
    if (useReaction.getState() === reaction) useReaction.setState(null, true);
  };
  window.setTimeout(clear, 1450);
  return clear;
}

export function usePipReaction(date: string) {
  const reaction = useReaction();
  return reaction?.date === date && reaction.generation === getAuthSessionGeneration() ? reaction.kind : null;
}
