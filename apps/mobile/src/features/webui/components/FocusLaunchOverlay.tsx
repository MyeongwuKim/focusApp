import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import align from "../../../../assets/images/align.json";
import { launchPresentation } from "../launchPresentation";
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

/** 이동하는 경계 왼쪽은 연속된 면으로, 남은 구간은 캡슐로 표시한다. */
function DownloadRail({ percent, reduceMotion }: { percent: number; reduceMotion: boolean }) {
  const remaining = percent === 100 ? 0 : Math.max(1, Math.round((100 - percent) * 8 / 100));
  const progress = useRef(new Animated.Value(percent)).current;
  useEffect(() => {
    if (reduceMotion !== false) {
      progress.setValue(percent);
      return;
    }
    const motion = Animated.timing(progress, {
      toValue:percent, duration:145, easing:Easing.out(Easing.cubic), useNativeDriver:false,
    });
    motion.start();
    return () => motion.stop();
  }, [percent, progress, reduceMotion]);

  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel="다운로드 진행률"
      accessibilityValue={{ min:0, max:100, now:percent }} style={styles.meter}>
      <Text style={styles.percent} maxFontSizeMultiplier={1.35}>{percent}%</Text>
      <View style={styles.rail}>
        <Animated.View style={[styles.fill, {
          width:progress.interpolate({ inputRange:[0,100], outputRange:["0%","100%"] }),
        }]} />
        {remaining > 0 && (
          <View style={[styles.remaining, { marginLeft:percent === 0 ? 0 : Math.min(6, 100 - percent) }]}>
            {Array.from({ length:remaining }, (_, i) => <View key={i} style={styles.segment} />)}
          </View>
        )}
      </View>
    </View>
  );
}

/** 시각적 로딩 문구는 생략하고 보조 기술에는 현재 단계를 알린다. */
export function FocusLaunchOverlay({
  statusMessage, isReady, onExitComplete, onOverlayReady, errorMessage, onRetry,
}: FocusLaunchOverlayProps) {
  const [reduceMotion, setReduceMotion] = useState<boolean | null>(null);
  const opacity = useRef(new Animated.Value(1)).current;
  const { label, percent } = launchPresentation(statusMessage);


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
    if (!isReady) {
      opacity.setValue(1);
      return;
    }
    if (reduceMotion !== false) {
      onExitComplete();
      return;
    }
    const motion = Animated.timing(opacity, {
      toValue:0, duration:320, easing:Easing.in(Easing.cubic), useNativeDriver:true,
    });
    motion.start(({ finished }) => { if (finished) onExitComplete(); });
    return () => motion.stop();
  }, [isReady, onExitComplete, opacity, reduceMotion]);

  return (
    <Animated.View style={[styles.overlay, { opacity }]} accessibilityViewIsModal onLayout={onOverlayReady}>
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
      ) : reduceMotion !== null && (
        <LaunchPages still={reduceMotion} ready={isReady}>
          {percent !== null ? (
            <DownloadRail percent={percent} reduceMotion={reduceMotion} />
          ) : (
            <View accessible accessibilityRole="progressbar" accessibilityLabel={label || "Daylo 준비 중"}
              accessibilityLiveRegion="polite" style={{ width: 1, height: 1 }} />
          )}
        </LaunchPages>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject, zIndex:30, backgroundColor:align.iris,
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
  meter: { width:"50%", alignItems:"flex-end", gap:8 },
  percent: { color:"#23232B", fontSize:17, fontWeight:"500", fontVariant:["tabular-nums"] },
  rail: { width:"100%", height:7, flexDirection:"row", overflow:"hidden" },
  remaining: { flex:1, flexDirection:"row", gap:3, overflow:"hidden" },
  segment: { flex:1, borderRadius:6, backgroundColor:"#EAE6FC" },
  fill: { height:"100%", borderRadius:6, backgroundColor:align.iris },
  retry: { backgroundColor:align.iris, paddingHorizontal:26, minHeight:48, borderRadius:18, justifyContent:"center" },
  retryText: { fontSize:16, fontWeight:"600", color:align.paper },
  pressed: { opacity:0.8 },
});
