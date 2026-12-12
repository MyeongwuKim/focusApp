import { useEffect, useRef, useState } from "react";
import "./settings-notifications.css";
import { captureAuthSession, isCurrentAuthSession } from "../../../api/authSession";
import type { UpdateNotificationSettingsInput } from "../../../api/notificationSettingsApi";
import {
  getNotificationPermissionStatus,
  requestNotificationPermission,
} from "../../../utils/notifications";
import { getNativeExpoPushToken, getNativeWebViewBridge, openAppPermissionSettings } from "../../../utils/nativeBridge";
import { TimePickerBottomSheet } from "../../../components/TimePickerBottomSheet";
import {
  useNotificationSettingsMutation,
  useNotificationSettingsQuery,
  usePushDeviceTokenMutation,
} from "../../../queries";
import { toast } from "../../../stores";
import { getUserFacingErrorMessage } from "../../../utils/errorMessage";

type ReminderIntervalOption = "30" | "60" | "90" | "120";
type ActiveDayMode = "weekday" | "everyday";
type PreviewTone = "soft" | "balanced" | "firm";
type NotificationTypeKey = "restEnd" | "incomplete" | "focusStart";
type TimePickerTarget = "start" | "end";

type NotificationTypeState = Record<NotificationTypeKey, boolean>;

const PUSH_TOKEN_REGISTRATION_RETRY_DELAYS_MS = [1200, 2500, 5000, 10000] as const;
const PUSH_TOKEN_REGISTRATION_MAX_RETRIES = PUSH_TOKEN_REGISTRATION_RETRY_DELAYS_MS.length;

const PREVIEW_COPY: Record<PreviewTone, Record<NotificationTypeKey, string>> = {
  soft: {
    restEnd: "휴식이 끝났어요. 천천히 다시 집중해볼까요?",
    incomplete: "아직 진행하지 않은 작업이 있어요. 가볍게 시작해볼까요?",
    focusStart: "집중 시간이에요. 오늘 목표부터 차분히 시작해볼까요?",
  },
  balanced: {
    restEnd: "휴식이 끝났어요. 지금 다시 집중을 시작해보세요.",
    incomplete: "아직 진행 중인 작업이 남아 있어요. 지금 이어가면 흐름을 유지할 수 있어요.",
    focusStart: "집중 시작 시간입니다. 우선순위 작업부터 진행해보세요.",
  },
  firm: {
    restEnd: "휴식 종료. 지금 바로 작업으로 복귀해 주세요.",
    incomplete: "진행 중인 작업이 남아 있습니다. 지금 바로 시작해 주세요.",
    focusStart: "집중 시작 시간입니다. 즉시 핵심 작업을 시작해 주세요.",
  },
};

// 상세 화면을 닫고 다시 열어도 같은 항목의 변경을 입력 순서대로 전송한다.
let pendingSave = Promise.resolve();

const notificationFields = {
  restEnd: "typeRestEnd", incomplete: "typeIncomplete", focusStart: "typeFocusStart",
} as const;

const notificationLabels = [
  ["restEnd", "휴식 종료"],
  ["incomplete", "미완료 작업 리마인드"],
  ["focusStart", "집중 시작 리마인드"],
] as const;

function NotificationSwitch({ label, checked, disabled, onToggle }: {
  label: string;
  checked: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  return (
    <button type="button" className="pref-row notification-switch" role="switch"
      aria-checked={checked} disabled={disabled} onClick={onToggle}>
      {label}
      <span aria-hidden="true" />
    </button>
  );
}

function NotificationOptions<T extends string>({ label, value, options, disabled, onSelect }: {
  label: string;
  value: T;
  options: [T, string][];
  disabled: boolean;
  onSelect: (next: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="notification-options">
      {options.map(([key, text]) => (
        <button key={key} type="button" disabled={disabled} aria-pressed={value === key} onClick={() => onSelect(key)}>
          <span className="pref-number">{text}</span>
        </button>
      ))}
    </div>
  );
}

/** 기기의 알림 권한과 서버에 저장한 시간대, 유형, 말투를 함께 관리한다. */
export function SettingsNotificationsView() {
  const { notificationSettingsQuery } = useNotificationSettingsQuery();
  const { updateNotificationSettingsMutation } = useNotificationSettingsMutation();
  const { registerPushDeviceTokenMutation } = usePushDeviceTokenMutation();

  const [isPermissionLoading, setIsPermissionLoading] = useState(true);
  const [isOn, setIsOn] = useState(false);
  const [permissionStatus, setPermissionStatus] = useState("unknown");
  const [reminderInterval, setReminderInterval] = useState<ReminderIntervalOption>("60");
  const [activeStartTime, setActiveStartTime] = useState("09:00");
  const [activeEndTime, setActiveEndTime] = useState("23:00");
  const [timePickerTarget, setTimePickerTarget] = useState<TimePickerTarget | null>(null);
  const [activeDayMode, setActiveDayMode] = useState<ActiveDayMode>("weekday");
  const [previewTone, setPreviewTone] = useState<PreviewTone>("soft");
  const [notificationTypes, setNotificationTypes] = useState<NotificationTypeState>({
    restEnd: true,
    incomplete: true,
    focusStart: true,
  });
  const [hasHydratedFromServer, setHasHydratedFromServer] = useState(false);
  const [pushTokenRegistrationAttemptSeed, setPushTokenRegistrationAttemptSeed] = useState(0);
  const lastRegisteredPushTokenRef = useRef<string>("");
  const hasTriedPushTokenRegistrationRef = useRef(false);
  const pushTokenRetryTimeoutRef = useRef<number | null>(null);
  const pushTokenRetryCountRef = useRef(0);

  const clearPushTokenRetry = () => {
    if (pushTokenRetryTimeoutRef.current !== null) {
      window.clearTimeout(pushTokenRetryTimeoutRef.current);
      pushTokenRetryTimeoutRef.current = null;
    }
  };

  const schedulePushTokenRetry = () => {
    if (pushTokenRetryCountRef.current >= PUSH_TOKEN_REGISTRATION_MAX_RETRIES) {
      return;
    }

    const retryIndex = pushTokenRetryCountRef.current;
    const delay = PUSH_TOKEN_REGISTRATION_RETRY_DELAYS_MS[retryIndex];
    pushTokenRetryCountRef.current += 1;
    clearPushTokenRetry();
    pushTokenRetryTimeoutRef.current = window.setTimeout(() => {
      hasTriedPushTokenRegistrationRef.current = false;
      setPushTokenRegistrationAttemptSeed((prev) => prev + 1);
    }, delay);
  };

  useEffect(() => {
    return () => {
      clearPushTokenRetry();
    };
  }, []);

  useEffect(() => {
    const settings = notificationSettingsQuery.data;
    if (!settings || hasHydratedFromServer) {
      return;
    }

    const normalizedInterval = [30, 60, 90, 120].includes(settings.intervalMinutes)
      ? (String(settings.intervalMinutes) as ReminderIntervalOption)
      : "60";
    const normalizedDayMode = settings.dayMode === "everyday" ? "everyday" : "weekday";
    const normalizedTone = (
      settings.tone === "balanced" || settings.tone === "firm" ? settings.tone : "soft"
    ) as PreviewTone;

    setIsOn(settings.pushEnabled);
    setReminderInterval(normalizedInterval);
    setActiveStartTime(settings.activeStartTime || "09:00");
    setActiveEndTime(settings.activeEndTime || "23:00");
    setActiveDayMode(normalizedDayMode);
    setPreviewTone(normalizedTone);
    setNotificationTypes({
      restEnd: settings.typeRestEnd,
      incomplete: settings.typeIncomplete,
      focusStart: settings.typeFocusStart,
    });
    setHasHydratedFromServer(true);
  }, [hasHydratedFromServer, notificationSettingsQuery.data]);

  useEffect(() => {
    let cancelled = false;

    const refreshPermissionStatus = async () => {
      if (!cancelled) {
        setIsPermissionLoading(true);
      }
      const status = await getNotificationPermissionStatus();
      if (cancelled) {
        return;
      }

      const resolvedStatus = status.status || "unknown";
      setPermissionStatus(resolvedStatus);
      setIsPermissionLoading(false);
    };

    void refreshPermissionStatus();

    const handleFocus = () => {
      void refreshPermissionStatus();
    };
    window.addEventListener("focus", handleFocus);

    return () => {
      cancelled = true;
      window.removeEventListener("focus", handleFocus);
    };
  }, []);

  // 조회나 기기 권한 변경으로 계정의 알림 선택을 덮어쓰지 않도록 조작한 필드만 저장한다.
  function saveChange(change: UpdateNotificationSettingsInput) {
    const session = captureAuthSession();
    pendingSave = pendingSave.then(async () => {
      if (!isCurrentAuthSession(session)) return;
      try {
        await updateNotificationSettingsMutation.mutateAsync(change);
      } catch (error) {
        if (!isCurrentAuthSession(session)) return;
        toast.error(getUserFacingErrorMessage(error, "알림 설정 저장 중 오류가 발생했어요."), "저장 실패");
      }
    });
  }

  useEffect(() => {
    if (!hasHydratedFromServer || !isOn || permissionStatus !== "granted") {
      hasTriedPushTokenRegistrationRef.current = false;
      pushTokenRetryCountRef.current = 0;
      clearPushTokenRetry();
      return;
    }

    clearPushTokenRetry();

    if (hasTriedPushTokenRegistrationRef.current) {
      return;
    }
    hasTriedPushTokenRegistrationRef.current = true;

    void (async () => {
      const snapshot = await getNativeExpoPushToken();
      if (!snapshot.pushToken) {
        schedulePushTokenRetry();
        return;
      }
      if (snapshot.pushToken === lastRegisteredPushTokenRef.current) {
        pushTokenRetryCountRef.current = 0;
        return;
      }

      try {
        await registerPushDeviceTokenMutation.mutateAsync({
          pushToken: snapshot.pushToken,
          platform: snapshot.platform,
        });
        lastRegisteredPushTokenRef.current = snapshot.pushToken;
        pushTokenRetryCountRef.current = 0;
      } catch (error) {
        const message = getUserFacingErrorMessage(error, "푸쉬 토큰 등록 중 오류가 발생했어요.");
        toast.error(message, "토큰 등록 실패");
        schedulePushTokenRetry();
      }
    })();
  }, [
    hasHydratedFromServer,
    isOn,
    permissionStatus,
    pushTokenRegistrationAttemptSeed,
    registerPushDeviceTokenMutation.mutateAsync,
  ]);

  const handleToggle = async () => {
    if (isOn) {
      setIsOn(false);
      saveChange({ pushEnabled: false });
      return;
    }

    if (permissionStatus === "granted") {
      setIsOn(true);
      saveChange({ pushEnabled: true, systemPermission: permissionStatus });
      return;
    }

    const session = captureAuthSession();
    const requested = await requestNotificationPermission();
    if (!isCurrentAuthSession(session)) return;
    setPermissionStatus(requested.status || "unknown");
    if (requested.granted) {
      setIsOn(true);
      saveChange({ pushEnabled: true, systemPermission: requested.status });
      return;
    }
    openAppPermissionSettings();
  };

  const isLoading = isPermissionLoading || notificationSettingsQuery.isLoading || !hasHydratedFromServer;
  const disabled = isLoading || !isOn;
  const previewCopy = PREVIEW_COPY[previewTone];

  // 조회 실패 시 기본값을 서버 설정으로 덮어쓰지 않도록 수신 전에는 수정할 수 없다.
  if (!hasHydratedFromServer) {
    return (
      <section className="pref-group">
        {notificationSettingsQuery.isError ? (
          <button type="button" className="pref-row" onClick={() => void notificationSettingsQuery.refetch()}>
            알림 설정을 불러오지 못했어요
            <span className="notification-action">다시 시도</span>
          </button>
        ) : <div className="pref-row" role="status">알림 설정을 불러오는 중…</div>}
      </section>
    );
  }

  return (
    <>
      <section className="pref-group">
        <NotificationSwitch label="푸시 알림" checked={isOn} disabled={isLoading} onToggle={handleToggle} />
        {permissionStatus === "denied" && (
          <div className="pref-row">
            <span className="notification-permission">기기에서 알림이 차단되어 있어요.</span>
            {getNativeWebViewBridge() && <button type="button" className="notification-action min-h-11" onClick={openAppPermissionSettings}>기기 설정</button>}
          </div>
        )}
        {permissionStatus === "unsupported" && (
          <div className="pref-row notification-permission">이 환경에서는 알림을 지원하지 않아요.</div>
        )}
      </section>

      <h2 className="pref-label">알림 시간</h2>
      <section className="pref-group">
        <button type="button" className="pref-row" disabled={disabled} onClick={() => setTimePickerTarget("start")}>
          시작 시간 <span className="pref-number notification-action">{activeStartTime}</span>
        </button>
        <button type="button" className="pref-row" disabled={disabled} onClick={() => setTimePickerTarget("end")}>
          종료 시간 <span className="pref-number notification-action">{activeEndTime}</span>
        </button>
        <div className="pref-row">
          요일
          <NotificationOptions label="요일" value={activeDayMode} disabled={disabled} onSelect={next => { setActiveDayMode(next); saveChange({ dayMode: next }); }}
            options={[["weekday", "평일만"], ["everyday", "매일"]]} />
        </div>
      </section>

      <h2 className="pref-label">리마인드 간격</h2>
      <section className="pref-group">
        <div className="pref-block">
          <NotificationOptions label="리마인드 간격" value={reminderInterval} disabled={disabled} onSelect={next => { setReminderInterval(next); saveChange({ intervalMinutes: Number(next) }); }}
            options={[["30", "30분"], ["60", "60분"], ["90", "90분"], ["120", "120분"]]} />
        </div>
      </section>

      <h2 className="pref-label">알림 종류</h2>
      <section className="pref-group">
        {notificationLabels.map(([key, label]) => (
          <NotificationSwitch key={key} label={label} checked={notificationTypes[key]} disabled={disabled}
            onToggle={() => {
              const next = !notificationTypes[key];
              setNotificationTypes(prev => ({ ...prev, [key]: next }));
              saveChange({ [notificationFields[key]]: next });
            }} />
        ))}
      </section>

      <h2 className="pref-label">알림 톤 미리보기</h2>
      <section className="pref-group">
        <div className="pref-block">
          <NotificationOptions label="알림 톤" value={previewTone} disabled={disabled} onSelect={next => { setPreviewTone(next); saveChange({ tone: next }); }}
            options={[["soft", "포근한 톤"], ["balanced", "기본 톤"], ["firm", "단호한 톤"]]} />
          <dl className="notification-examples">
            {notificationLabels.map(([key, label]) => (
              <div key={key}>
                <dt>{label}{!notificationTypes[key] && " · 꺼짐"}</dt>
                <dd>{previewCopy[key]}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
      <TimePickerBottomSheet
        portalTarget={typeof document !== "undefined" ? document.querySelector(".daylo-root") : null}
        isOpen={timePickerTarget !== null}
        title={timePickerTarget === "start" ? "시작 시간 선택" : "종료 시간 선택"}
        initialValue={timePickerTarget === "start" ? activeStartTime : activeEndTime}
        onClose={() => setTimePickerTarget(null)}
        onApply={(next) => {
          if (timePickerTarget === "start") {
            setActiveStartTime(next);
            saveChange({ activeStartTime: next });
            return;
          }
          setActiveEndTime(next);
          saveChange({ activeEndTime: next });
        }}
      />
    </>
  );
}
