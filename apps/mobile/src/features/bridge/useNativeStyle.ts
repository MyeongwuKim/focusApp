import * as FileSystem from "expo-file-system/legacy";
import { useCallback, useEffect, useRef, useState } from "react";
import { useColorScheme } from "react-native";
import { nativeAppearance, originalStyle, parseDayloStyle, readStyleMirror, type DayloStyle } from "../../shared/dayloColor";

const path = FileSystem.documentDirectory && FileSystem.documentDirectory + "daylo.style.v1.json";
let pendingWrite = Promise.resolve();

/** 번들 경로가 바뀌어도 초기 화면 색상을 복원한다. 새 웹 설정이 오면 해당 값이 우선한다. */
export function useNativeStyle() {
  const system = useColorScheme();
  const [saved, setSaved] = useState<DayloStyle | null>(null);
  const lastStored = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function restore() {
      const raw = path && await FileSystem.readAsStringAsync(path).catch(() => null);
      if (cancelled) return;
      const restored = raw ? readStyleMirror(raw) : null;
      lastStored.current = restored ? JSON.stringify(restored) : null;
      setSaved(restored ?? originalStyle);
    }
    void restore();
    return () => { cancelled = true; };
  }, []);

  const syncStyle = useCallback((payload: unknown) => {
    const next = parseDayloStyle(payload);
    if (!next) return;
    const serialized = JSON.stringify(next);
    if (lastStored.current === serialized) return;
    lastStored.current = serialized;
    setSaved(next);
    // 빠르게 연속 선택해도 늦은 쓰기가 최신 선택을 덮지 않도록 직렬화한다.
    if (path) {
      pendingWrite = pendingWrite.then(() => FileSystem.writeAsStringAsync(path, serialized)).catch(() => {
        if (lastStored.current === serialized) lastStored.current = null;
      });
    }
  }, []);

  const style = saved ?? originalStyle;
  const resolved = style.mode === "system" ? system ?? style.resolved : style.mode;
  return {
    ready: saved !== null,
    palette: nativeAppearance(style, system),
    statusBar: resolved === "dark" ? "light" as const : "dark" as const,
    script: "window.__DAYLO_STYLE__=" + JSON.stringify({ ...style, resolved }) + ";true;",
    syncStyle,
  };
}
