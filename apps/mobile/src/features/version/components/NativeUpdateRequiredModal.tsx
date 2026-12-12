import { useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { NativePalette } from "../../../shared/dayloColor";

type NativeUpdateRequiredModalProps = {
  palette: NativePalette;
  onUpdatePress: () => void;
};

/** 기존 최소 버전 정책에 따라 스토어 업데이트 버튼을 표시한다. */
export function NativeUpdateRequiredModal({
  palette,
  onUpdatePress,
}: NativeUpdateRequiredModalProps) {
  const styles = useMemo(() => createStyles(palette), [palette]);
  return (
    <View style={styles.overlay}>
      <View style={styles.card}>
        <View style={styles.textWrap}>
          <Text accessibilityRole="header" style={styles.title}>업데이트가 필요해요</Text>
          <Text style={styles.description}>
            최신 버전에 새로운 기능이 포함되어 있어요.{"\n"}
            업데이트 후 다시 실행해주세요.
          </Text>
        </View>

        <View style={styles.footer}>
          <Pressable accessibilityRole="button" style={styles.primaryButton} onPress={onUpdatePress}>
            <Text style={styles.primaryButtonText}>업데이트하기</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const createStyles = (dayloColor: NativePalette) => StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 40,
    paddingHorizontal: 20,
    backgroundColor: dayloColor.canvas,
    alignItems: "center",
    justifyContent: "center",
  },
  card: {
    width: "100%",
    maxWidth: 430,
    borderRadius: dayloColor.radius,
    backgroundColor: dayloColor.surface,
    borderWidth: 1,
    borderColor: dayloColor.stroke,
    paddingHorizontal: 18,
    paddingTop: 22,
    paddingBottom: 18,
  },
  textWrap: {
    gap: 8,
  },
  title: {
    fontSize: 28,
    fontWeight: "800",
    color: dayloColor.text,
    letterSpacing: -0.3,
  },
  description: {
    fontSize: 15,
    lineHeight: 24,
    color: dayloColor.textMuted,
  },
  footer: {
    marginTop: 22,
    width: "100%",
  },
  primaryButton: {
    width: "100%",
    borderRadius: dayloColor.buttonRadius,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
    backgroundColor: dayloColor.primary,
    minHeight: 48,
  },
  primaryButtonText: {
    color: dayloColor.onPrimary,
    fontWeight: "800",
    fontSize: 14,
  },
});
