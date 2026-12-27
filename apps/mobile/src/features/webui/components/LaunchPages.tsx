import { useEffect, useRef } from "react";
import { Animated, Image, StyleSheet, useWindowDimensions, View } from "react-native";
import pip from "../../../../assets/images/pip.json";
import { noteProgress } from "../launchPresentation";

const widths = [0.36, 0.30, 0.33, 0.23];

/** 홈과 같은 원화에서 눈만 분리해 노트 쪽으로 시선을 옮기고 깜빡인다. */
function ReadingPip({ size, still, finishing }: { size: number; still: boolean; finishing: boolean }) {
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    phase.setValue(0);
    if (still) return;
    if (finishing) {
      phase.setValue(0.71);
      const blink = Animated.timing(phase, {
        toValue:0.85, duration:210, isInteraction:false, useNativeDriver:true,
      });
      blink.start();
      return () => blink.stop();
    }
    const motion = Animated.loop(Animated.timing(phase, {
      toValue: 1, duration: 3600, isInteraction: false, useNativeDriver: true,
    }));
    motion.start();
    return () => motion.stop();
  }, [phase, still, finishing]);
  const unit = size / 512;
  const glance = phase.interpolate({ inputRange: [0, 0.5, 1], outputRange: [-10 * unit, 8 * unit, -10 * unit] });
  const blink = phase.interpolate({ inputRange: [0, 0.74, 0.78, 0.82, 1], outputRange: [1, 1, 0.12, 1, 1] });
  return (
    <View style={{ position:"absolute", right:-size * 0.17, bottom:-size * 0.26,
      width:size, height:size, transform:[{ rotate:"-6deg" }] }}>
      <View style={[StyleSheet.absoluteFill, { transform:[{ rotate:"-10deg" }] }]}>
        {pip.eyes.map(({ cx, cy, rx, ry }) => (
          <Animated.View key={cx} style={{ position:"absolute", left:(cx-rx)*unit, top:(cy-ry+5)*unit,
            width:rx*2*unit, height:ry*2*unit, borderRadius:rx*unit, backgroundColor:pip.ink,
            transform:[{ translateX:glance }, { scaleY:blink }] }} />
        ))}
      </View>
    </View>
  );
}

/** 노트의 네 줄은 다운로드 구간을 나타낸다. 실제 할 일 데이터와는 연결하지 않는다. */
export function LaunchPages({ still, progress, onReady, finishing }: { still: boolean; finishing: boolean; progress: number | null; onReady?: () => void }) {
  const { width, height } = useWindowDimensions();
  const size = Math.min(width, height * 0.83, 510);
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{
      position:"absolute", top:"44%", marginTop:-size*0.31, width:size*0.62, height:size*0.62,
    }}>
      <Image source={require("../../../../assets/images/daylo-progress.png")} fadeDuration={0}
        onLoadEnd={onReady} style={{ position:"absolute", top:-size*0.19, left:-size*0.19, width:size, height:size }} />
      <View style={[styles.note, { width:size*0.58, height:size*0.62, borderRadius:size*0.05,
        paddingHorizontal:size*0.08, paddingTop:size*0.21 }]}>
        {widths.map((width, index) => {
          const fill = noteProgress(progress, index);
          return (
            <View key={index} style={{ flexDirection:"row", alignItems:"center", gap:size*0.03, marginBottom:size*0.05 }}>
              <View style={[styles.circle, { width:size*0.035, height:size*0.035 }, fill === 100 && styles.done]}>
                {fill === 100 && <View style={[styles.tick, { width:size*0.018, height:size*0.01 }]} />}
              </View>
              <View style={{ width:size*width, height:size*0.02, borderRadius:8, backgroundColor:"transparent" }}>
                <View style={{ width:`${fill}%`, height:"100%", borderRadius:8, backgroundColor:"#7665D6" }} />
              </View>
            </View>
          );
        })}
      </View>
      <ReadingPip size={size*0.27} still={still} finishing={finishing} />
    </View>
  );
}

const styles = StyleSheet.create({
  note: { position:"absolute", transform:[{ rotate:"-5deg" }] },
  circle: { borderRadius:20, alignItems:"center", justifyContent:"center" },
  done: { backgroundColor:"#EDEAFD", borderColor:"#EDEAFD" },
  tick: { borderLeftWidth:1.5, borderBottomWidth:1.5, borderColor:"#6957CA",
    transform:[{ translateY:-1 }, { rotate:"-45deg" }] },
});
