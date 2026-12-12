import { useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { NativePalette } from "../../../shared/dayloColor";

type PermissionIntroModalProps = {
  palette: NativePalette;
  isRequestingNotificationPermission: boolean;
  onRequestNotificationPermission: () => void;
};

/**
 * 시스템 알림 권한을 요청하기 전에 목적을 알려준다. 기존 알림 권한 처리와 진입 시점은
 * 유지하며, 요청 중에는 버튼을 중복으로 누르지 못하도록 비활성화한다.
 */
export function PermissionIntroModal({
  palette,
  isRequestingNotificationPermission,
  onRequestNotificationPermission,
}: PermissionIntroModalProps) {
  const styles = useMemo(() => createStyles(palette), [palette]);
  return (
    <View style={styles.permissionIntroOverlay}>
      <View style={styles.permissionIntroCard}>
        <Text accessibilityRole="header" style={styles.permissionRowTitle}>알림 설정</Text>
        <View style={styles.permissionTextWrap}>
          <Text style={styles.permissionEyebrow}>필요한 순간을 놓치지 않게</Text>
          <Text style={styles.permissionRowDescription}>
            시작 시간과 미완료 할 일을 알려드릴게요.{"\n"}
            알림을 받아볼까요?
          </Text>
        </View>
        <View style={styles.permissionFooterActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: isRequestingNotificationPermission }}
            style={({ pressed }) => [
              styles.permissionPrimaryButtonSingle,
              pressed && styles.permissionPrimaryButtonPressed,
              isRequestingNotificationPermission && styles.permissionPrimaryButtonDisabled,
            ]}
            onPress={onRequestNotificationPermission}
            disabled={isRequestingNotificationPermission}
          >
            <Text style={styles.permissionPrimaryButtonText}>
              {isRequestingNotificationPermission ? "권한 확인 중..." : "알림 허용하기"}
            </Text>
          </Pressable>
          <Text style={styles.permissionFootnote}>나중에 설정에서 언제든 바꿀 수 있어요.</Text>
        </View>
      </View>
    </View>
  );
}

const createStyles = (dayloColor: NativePalette) => StyleSheet.create({
  permissionIntroOverlay: {
    ...StyleSheet.absoluteFillObject,
    paddingHorizontal: 24,
    backgroundColor: dayloColor.canvas,
    alignItems: "center",
    justifyContent: "center",
  },
  permissionIntroCard: {
    width: "100%",
    maxWidth: 430,
    borderRadius: dayloColor.radius,
    backgroundColor: dayloColor.surface,
    borderWidth: 1,
    borderColor: dayloColor.stroke,
    padding: 24,
  },
  permissionRowTitle: {
    marginBottom: 24,
    fontSize: 27,
    fontWeight: "700",
    color: dayloColor.text,
  },
  permissionTextWrap: {
    gap: 8,
  },
  permissionEyebrow: {
    fontSize: 18,
    lineHeight: 25,
    fontWeight: "600",
    color: dayloColor.text,
  },
  permissionRowDescription: {
    fontSize: 15,
    lineHeight: 24,
    color: dayloColor.textMuted,
  },
  permissionFooterActions: {
    marginTop: 28,
    width: "100%",
    alignItems: "center",
    gap: 12,
  },
  permissionPrimaryButtonSingle: {
    width: "100%",
    minHeight: 48,
    borderRadius: dayloColor.buttonRadius,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
    backgroundColor: dayloColor.primary,
  },
  permissionPrimaryButtonPressed: {
    opacity: 0.83,
  },
  permissionPrimaryButtonDisabled: {
    opacity: 0.62,
  },
  permissionPrimaryButtonText: {
    color: dayloColor.onPrimary,
    fontWeight: "700",
    fontSize: 16,
  },
  permissionFootnote: {
    fontSize: 13,
    color: dayloColor.textMuted,
    textAlign: "center",
  },
});
