import { useEffect, useRef } from "react";
import { Animated, Easing, Platform, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import align from "../../../../assets/images/align.json";

const widths = ["58%", "83%", "66%", "88%", "49%"] as const;

/** 체크와 선은 로딩 장식이다. 다운로드 값은 별도 레일에서만 표시한다. */
export function LaunchPages({ still, ready, children }: {
  still: boolean;
  ready: boolean;
  children: React.ReactNode;
}) {
  const { width, height } = useWindowDimensions();
  const size = Math.min(width * 0.82, height * 0.46, 370);
  const entrance = useRef(new Animated.Value(0)).current;
  const loop = useRef(new Animated.Value(0)).current;
  const exit = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (still) {
      entrance.setValue(1);
      loop.setValue(0.55);
      return;
    }
    const rise = Animated.timing(entrance, {
      toValue: 1, duration: 540, easing: Easing.out(Easing.cubic), useNativeDriver: true,
    });
    rise.start();
    return () => rise.stop();
  }, [entrance, loop, still]);

  useEffect(() => {
    if (still || ready) return;
    const motion = Animated.loop(Animated.timing(loop, {
      toValue: 1, duration: 2300, easing: Easing.linear, isInteraction: false,
      useNativeDriver: Platform.OS !== "web",
    }));
    motion.start();
    return () => motion.stop();
  }, [loop, ready, still]);

  useEffect(() => {
    const settle = Animated.timing(exit, {
      toValue: ready ? 1 : 0, duration: still ? 0 : 280,
      easing: Easing.inOut(Easing.cubic), useNativeDriver: true,
    });
    settle.start();
    return () => settle.stop();
  }, [exit, ready, still]);

  const float = loop.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, -5, 0] });
  return (
    <Animated.View style={{ width: size, height: size * 1.5, transform: [{ translateY: float }] }}>
      {["#A59AF9", "#D4CEFF", align.paper].map((color, index) => {
        const front = index === 2;
        const lift = entrance.interpolate({
          inputRange: [index * 0.19, 1], outputRange: [height, 0], extrapolate: "clamp",
        });
        const angle = exit.interpolate({ inputRange: [0, 1], outputRange: [`${7 - index * 5.5}deg`, "0deg"] });
        const offset = exit.interpolate({ inputRange: [0, 1], outputRange: [(index - 1) * size * 0.08, 0] });
        return (
          <Animated.View key={color} style={[styles.page, {
            backgroundColor: color, borderRadius: size * 0.09, padding: size * 0.085,
            transform: [{ translateY: Animated.add(lift, offset) }, { rotate: angle },
              { scale: exit.interpolate({ inputRange: [0, 1], outputRange: [1, 1.1] }) }],
          }]}>
            {front && <>
              <View style={styles.header}>
                <Text accessible={false} allowFontScaling={false} style={{
                  fontSize: size * 0.245, fontWeight: "700", color: align.iris, letterSpacing: -size * 0.014,
                }}>01</Text>
                {children}
              </View>
              {widths.map((width, row) => {
                const start = row * 0.08;
                const draw = loop.interpolate({
                  inputRange: [start, start + 0.17, 0.84, 1], outputRange: [0, 1, 1, 0], extrapolate: "clamp",
                });
                const check = loop.interpolate({
                  inputRange: [start + 0.17, start + 0.24, 0.78, 0.93], outputRange: [0, 1, 1, 0], extrapolate: "clamp",
                });
                const d = size * 0.09;
                return (
                  <View key={row} style={styles.row} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                    <View style={{ width: d, height: d, borderRadius: d, borderWidth: 1, borderColor: "#BDB8D6" }}>
                      <Animated.View style={[styles.checked, { opacity: check, borderRadius: d }]}>
                        <View style={{ width: d * 0.45, height: d * 0.24, borderLeftWidth: 2, borderBottomWidth: 2,
                          borderColor: align.paper, transform: [{ translateY: -1 }, { rotate: "-45deg" }] }} />
                      </Animated.View>
                    </View>
                    <View style={{ flex: 1, marginLeft: size * 0.06 }}>
                      <Animated.View style={{ width, height: size * 0.029, borderRadius: 8, backgroundColor: "#EAE8F4",
                        transformOrigin: "left center", transform: [{ scaleX: draw }] }}>
                        <Animated.View style={[styles.highlight, { opacity: check }]} />
                      </Animated.View>
                    </View>
                  </View>
                );
              })}
            </>}
          </Animated.View>
        );
      })}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  page: { ...StyleSheet.absoluteFillObject },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", height: "26%" },
  row: { flex: 1, flexDirection: "row", alignItems: "center" },
  checked: { position: "absolute", inset: -1, backgroundColor: align.iris, alignItems: "center", justifyContent: "center" },
  highlight: { ...StyleSheet.absoluteFillObject, backgroundColor: "#D6D0FF", borderRadius: 8 },
});
