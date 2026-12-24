import kinetic from "./audio/Kinetic.mp3";
import editorial from "./audio/Editorial.mp3";
import swiss from "./audio/Swiss.mp3";
import midnight from "./audio/Midnight.mp3";

import pulse from "./audio/Pulse.mp3";
import archive from "./audio/Archive.mp3";
import interlude from "./audio/Interlude.mp3";
import finale from "./audio/Finale.mp3";
import rewind from "./audio/Rewind.mp3";

/** 기간 전용곡과 공통곡 모두 WebView 번들에서 재생한다. */
export const tracks = { kinetic, editorial, swiss, midnight, pulse, archive, rewind, interlude, finale };
export type Track = keyof typeof tracks;
export type ReplayTheme = Exclude<Track, "interlude" | "finale">;
export const lengths: Record<Track, number> = {
  kinetic: 24, editorial: 24, swiss: 24, midnight: 24,
  pulse: 20, archive: 28, rewind: 48, interlude: 24, finale: 24,
};
