type Scheme = "light" | "dark";
type Preset = "original" | "studio" | "soft" | "folio";
export type DayloStyle = { preset: Preset; mode: Scheme | "system"; resolved: Scheme };
export const originalStyle: DayloStyle = { preset: "original", mode: "light", resolved: "light" };

/** 파일과 WebView에서 들어온 값은 허용된 식별자만 새 객체에 담는다. */
export function parseDayloStyle(input: unknown): DayloStyle | null {
  if (!input || typeof input !== "object") return null;
  const { preset, mode, resolved } = input as Partial<DayloStyle>;
  if (preset !== "original" && preset !== "studio" && preset !== "soft" && preset !== "folio") return null;
  if (resolved !== "light" && resolved !== "dark") return null;
  if (mode !== "system" && mode !== resolved) return null;
  return { preset, mode, resolved };
}

export function readStyleMirror(raw: string) {
  try {
    return parseDayloStyle(JSON.parse(raw));
  } catch {
    return null;
  }
}

function palette(canvas: string, surface: string, text: string, primary: string, onPrimary: string,
  textMuted: string, stroke: string, radius: number, buttonRadius: number) {
  return { canvas, surface, text, primary, onPrimary, textMuted, stroke, radius, buttonRadius };
}

// 웹 번들이 바뀌어도 임의의 CSS나 색상 문자열을 네이티브로 전달하지 않는다.
const colors = {
  original: {
    light: palette("#F8F7F4", "#FFFFFF", "#23232B", "#6352E8", "#FFFFFF", "#686671", "#E2E0E6", 20, 12),
    dark: palette("#17171D", "#24242E", "#F6F5FF", "#B5AAFF", "#1C153B", "#C8C5D5", "#464653", 20, 12),
  },
  studio: {
    light: palette("#F3F3F0", "#FFFFFF", "#191919", "#191919", "#FFFFFF", "#525252", "#454545", 2, 2),
    dark: palette("#101010", "#1A1A1A", "#FAFAFA", "#FAFAFA", "#101010", "#CECECE", "#999999", 2, 2),
  },
  soft: {
    light: palette("#F1F6F1", "#FCFFFC", "#19332D", "#256756", "#FFFFFF", "#52665F", "#C5DAD2", 32, 28),
    dark: palette("#13221E", "#1E332D", "#F2FFF7", "#97DFC1", "#103328", "#BBD7CF", "#47695D", 32, 28),
  },
  folio: {
    light: palette("#F4EBDD", "#FFFAF0", "#39291F", "#78442D", "#FFFFFF", "#685849", "#C8B9A2", 7, 6),
    dark: palette("#251E19", "#342922", "#FFF3DE", "#F0BD92", "#352014", "#D8C7B9", "#796757", 7, 6),
  },
};

export type NativePalette = ReturnType<typeof palette>;

/** 시스템 모드에서만 기기 테마를 따르고, 조회할 수 없으면 웹이 마지막으로 보고한 값을 쓴다. */
export function nativeAppearance(style: DayloStyle, system: Scheme | null | undefined) {
  return colors[style.preset][style.mode === "system" ? system ?? style.resolved : style.mode];
}
