import { useEffect } from "react";
import { Image, StyleSheet, View } from "react-native";
import { Canvas, Group, Path, RoundedRect, Skia, usePathInterpolation } from "@shopify/react-native-skia";
import { cancelAnimation, Easing, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import align from "../../../../assets/images/align.json";

export const MARK_SIZE = 180;
const paths = [align.curve, align.settling, align.aligned].map(path => Skia.Path.MakeFromSVGString(path)!);
const range = [0, 0.78, 1];
const scale = MARK_SIZE / align.size;

/** Launch Screen과 같은 원화를 먼저 띄우고 확인 중에만 페이지 안쪽 획을 정렬한다. */
export function AlignMark({ checking, reduceMotion, onLoad }: {
  checking: boolean;
  reduceMotion: boolean;
  onLoad?: () => void;
}) {
  const progress = useSharedValue(0);
  const curve = usePathInterpolation(progress, range, paths);
  useEffect(() => {
    if (reduceMotion) {
      progress.value = 0;
    } else if (checking) {
      progress.value = withRepeat(withTiming(1, {
        duration:1050, easing:Easing.inOut(Easing.cubic),
      }), -1, true);
    } else {
      progress.value = withTiming(0, { duration:240 });
    }
    return () => cancelAnimation(progress);
  }, [checking, progress, reduceMotion]);

  return (
    <View style={styles.mark} accessible accessibilityLabel="데일로" accessibilityRole="image">
      <Image source={require("../../../../assets/images/daylo-launch.png")} style={styles.mark}
        onLoadEnd={onLoad} accessibilityIgnoresInvertColors fadeDuration={0} />
      {!reduceMotion && (
        <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
          <Group transform={[{ scale }]}>
            <RoundedRect x={0} y={0} width={align.size} height={align.size} r={align.radius} color={align.iris} />
            <Path path={align.page} color={align.paper} />
            <Path path={align.dot} color={align.iris} />
            <Path path={align.line} color={align.iris} />
            <Path path={curve} color={align.iris} />
          </Group>
        </Canvas>
      )}
    </View>
  );
}
const styles = StyleSheet.create({ mark:{ width:MARK_SIZE, height:MARK_SIZE } });
