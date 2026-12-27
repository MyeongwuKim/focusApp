import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import align from "../../../../assets/images/align.json";
import { advanceProgress, launchPresentation, noteTarget } from "../launchPresentation";
import type { WebUiVersionProgress } from "../webUiVersionWorker";
import { LaunchPages } from "./LaunchPages";

type FocusLaunchOverlayProps = {
  statusMessage: WebUiVersionProgress;
  isReady: boolean;
  onExitComplete: () => void;
  onOverlayReady?: () => void;
  errorMessage?: string;
  onRetry?: () => void;
};

/** 잦은 전송 이벤트가 들어와도 다음 프레임을 취소하지 않고 목표만 바꾼다. */
function useNoteProgress(target: number | null, reduced: boolean | null) {
  const [shown, setShown] = useState(0);
  const animation = useRef({ goal:0, value:0, previous:0, frame:null as number | null });
  useEffect(() => {
    const state = animation.current;
    return () => {
      if (state.frame !== null) cancelAnimationFrame(state.frame);
      state.frame = null;
    };
  }, []);

  useEffect(() => {
    const state = animation.current;
    state.goal = target ?? 0;
    if (!state.goal || reduced !== false) {
      if (state.frame !== null) cancelAnimationFrame(state.frame);
      state.frame = null;
      state.value = reduced ? state.goal : 0;
      setShown(state.value);
      return;
    }
    if (state.frame !== null || state.value === state.goal) return;
    function tick() {
      const now = performance.now();
      state.value = advanceProgress(state.value, state.goal, now - state.previous);
      state.previous = now;
      setShown(Math.floor(state.value));
      state.frame = state.value < state.goal ? requestAnimationFrame(tick) : null;
    }
    state.previous = performance.now();
    state.frame = requestAnimationFrame(tick);
  }, [target, reduced]);
  if (target === null || reduced === true) return target;
  return Math.min(target, shown);
}

/** 실제 설치가 끝났을 때만 완료 동작을 기다린다. 일반 실행은 즉시 기존 전환을 시작한다. */
export function FocusLaunchOverlay({
  statusMessage, isReady, onExitComplete, onOverlayReady, errorMessage, onRetry,
}: FocusLaunchOverlayProps) {
  const [reduceMotion, setReduceMotion] = useState<boolean | null>(null);
  const opacity = useRef(new Animated.Value(1)).current;
  const { label, percent } = launchPresentation(statusMessage);
  const installed = statusMessage === "업데이트 적용 완료" && !errorMessage;
  const progress = useNoteProgress(errorMessage ? 0 : noteTarget(statusMessage, percent), reduceMotion);
  const finishing = installed && isReady && progress === 100 && reduceMotion === false;
  const waiting = installed && reduceMotion === false && progress !== 100;


  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(enabled => {
      if (active) setReduceMotion(enabled);
    }).catch(() => { if (active) setReduceMotion(true); });
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (!isReady || waiting) {
      opacity.setValue(1);
      return;
    }
    if (reduceMotion !== false) {
      onExitComplete();
      return;
    }
    const motion = Animated.timing(opacity, {
      toValue:0, delay:finishing ? 220 : 0, duration:320, easing:Easing.in(Easing.cubic), useNativeDriver:true,
    });
    motion.start(({ finished }) => { if (finished) onExitComplete(); });
    return () => motion.stop();
  }, [isReady, onExitComplete, opacity, reduceMotion, waiting, finishing]);

  return (
    <Animated.View style={[styles.overlay, { opacity }]} accessibilityViewIsModal onLayout={errorMessage ? onOverlayReady : undefined}>
      {errorMessage ? (
        <ScrollView style={{ width: "100%" }} contentContainerStyle={styles.details}>
          <View style={styles.errorCard}>
            <Text accessibilityRole="alert" style={styles.status}>{errorMessage}</Text>
            {onRetry && (
              <Pressable accessibilityRole="button" onPress={onRetry}
                style={({ pressed }) => [styles.retry, pressed && styles.pressed]}>
                <Text style={styles.retryText}>다시 시도</Text>
              </Pressable>
            )}
          </View>
        </ScrollView>
      ) : (
        <>
          <LaunchPages onReady={onOverlayReady} still={reduceMotion !== false || (isReady && !installed)}
            finishing={finishing} progress={progress} />
          <View style={styles.meter} accessible accessibilityRole="progressbar"
            accessibilityLabel={label || "Daylo 준비 중"} accessibilityLiveRegion="polite"
            accessibilityValue={percent === null ? undefined : { min:0, max:100, now:percent }}>
            <Text style={styles.label} maxFontSizeMultiplier={1.5}>
              {label}{percent !== null && <Text style={styles.percent}>  {progress}%</Text>}
            </Text>
          </View>
        </>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject, zIndex:30, backgroundColor:align.canvas,
    alignItems:"center", justifyContent:"center",
  },
  details: {
    flexGrow:1, justifyContent:"center", paddingHorizontal:24, paddingVertical:64,
  },
  errorCard: {
    width:"100%", maxWidth:360, backgroundColor:align.paper, borderRadius:28, padding:24,
    alignItems:"center", gap:16,
  },
  status: { color:"#23232B", fontSize:21, lineHeight:29, fontWeight:"600", letterSpacing:-0.55, textAlign:"center" },
  meter: { position:"absolute", bottom:"13%", alignItems:"center" },
  label: { color:"#696675", fontSize:15, fontWeight:"500" },
  percent: { color:"#6252CE", fontWeight:"700", fontVariant:["tabular-nums"] },
  retry: { backgroundColor:align.iris, paddingHorizontal:26, minHeight:48, borderRadius:18, justifyContent:"center" },
  retryText: { fontSize:16, fontWeight:"600", color:align.paper },
  pressed: { opacity:0.8 },
});
