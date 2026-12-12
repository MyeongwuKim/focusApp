import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, Text, View } from "react-native";
import Reanimated, { FadeIn, FadeOut } from "react-native-reanimated";
import align from "../../../../assets/images/align.json";
import { launchPresentation } from "../launchPresentation";
import type { WebUiVersionProgress } from "../webUiVersionWorker";
import { AlignMark, MARK_SIZE } from "./AlignMark";

type FocusLaunchOverlayProps = {
  statusMessage: WebUiVersionProgress;
  isReady: boolean;
  onExitComplete: () => void;
  onMarkReady?: () => void;
  errorMessage?: string;
  onRetry?: () => void;
};

/** 이동하는 경계 왼쪽은 연속된 면으로, 남은 구간은 캡슐로 표시한다. */
function DownloadRail({ percent, reduceMotion }: { percent: number; reduceMotion: boolean }) {
  const remaining = percent === 100 ? 0 : Math.max(1, Math.round((100 - percent) * 8 / 100));
  const progress = useRef(new Animated.Value(percent)).current;
  useEffect(() => {
    if (reduceMotion) {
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
      <Text style={styles.percent}>{percent}%</Text>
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

/** 아이콘은 창 중앙에 고정하고 그 아래에서만 준비 단계와 재시도를 전환한다. */
export function FocusLaunchOverlay({
  statusMessage, isReady, onExitComplete, onMarkReady, errorMessage, onRetry,
}: FocusLaunchOverlayProps) {
  const [reduceMotion, setReduceMotion] = useState(true);
  const opacity = useRef(new Animated.Value(1)).current;
  const { label, percent } = launchPresentation(statusMessage);
  const checking = statusMessage === "버전 체크중..." && !errorMessage && !isReady;
  const showStatus = Boolean(errorMessage || label) && !isReady;

  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(enabled => {
      if (active) setReduceMotion(enabled);
    }).catch(() => undefined);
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
    if (reduceMotion) {
      onExitComplete();
      return;
    }
    const motion = Animated.timing(opacity, {
      toValue:0, duration:220, easing:Easing.out(Easing.cubic), useNativeDriver:true,
    });
    motion.start(({ finished }) => { if (finished) onExitComplete(); });
    return () => motion.stop();
  }, [isReady, onExitComplete, opacity, reduceMotion]);

  return (
    <Animated.View style={[styles.overlay, { opacity }]} accessibilityViewIsModal>
      <AlignMark checking={checking} reduceMotion={reduceMotion} onLoad={onMarkReady} />
      {showStatus && (
        <Reanimated.View style={styles.details}
          entering={reduceMotion ? undefined : FadeIn.duration(140)}
          exiting={reduceMotion ? undefined : FadeOut.duration(150)}>
          <Text accessibilityLiveRegion="polite" style={styles.status} maxFontSizeMultiplier={1.4}>
            {errorMessage || label}
          </Text>
          {errorMessage && onRetry ? (
            <Pressable accessibilityRole="button" onPress={onRetry}
              style={({ pressed }) => [styles.retry, pressed && styles.pressed]}>
              <Text style={styles.retryText}>다시 시도</Text>
            </Pressable>
          ) : percent !== null && !errorMessage ? (
            <DownloadRail percent={percent} reduceMotion={reduceMotion} />
          ) : null}
        </Reanimated.View>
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
    position:"absolute", top:"50%", marginTop:MARK_SIZE / 2 + 32, left:16, right:16,
    alignItems:"center", gap:16,
  },
  status: { color:"#23232B", fontSize:21, lineHeight:29, fontWeight:"600", letterSpacing:-0.55, textAlign:"center" },
  meter: { alignItems:"center", gap:20 },
  percent: { color:"#23232B", fontSize:17, fontWeight:"500", fontVariant:["tabular-nums"] },
  rail: { width:228, height:11, flexDirection:"row", overflow:"hidden" },
  remaining: { flex:1, flexDirection:"row", gap:6, overflow:"hidden" },
  segment: { flex:1, borderRadius:6, backgroundColor:"#EAE6FC" },
  fill: { height:"100%", borderRadius:6, backgroundColor:align.iris },
  retry: { backgroundColor:align.iris, paddingHorizontal:26, minHeight:48, borderRadius:18, justifyContent:"center" },
  retryText: { fontSize:16, fontWeight:"600", color:align.paper },
  pressed: { opacity:0.8 },
});
