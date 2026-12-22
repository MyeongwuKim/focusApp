import { useState } from "react";
import { useHistoryPreference } from "../features/thinking-space/historyPreference";
import { ActivityPrivacy } from "../features/settings/components/ActivityPrivacy";
import { useQuery } from "@tanstack/react-query";
import { FiChevronRight } from "react-icons/fi";
import { useLocation } from "react-router-dom";
import { SettingsNotificationsView } from "../features/settings/components/SettingsNotificationsView";
import { SettingsAccountView } from "../features/settings/components/SettingsAccountView";
import { settingsSection, settingsTitles, styleNames } from "../features/settings/menu";
import { StylePicker } from "../features/settings/StylePicker";
import { useDayloStyle } from "../features/daylo/styleStore";
import { TimerPreferences } from "../features/settings/TimerPreferences";
import { useTimerPreferences } from "../features/settings/timerDefaults";
import { useAppNavigation } from "../providers/AppNavigationProvider";
import { useNotificationSettingsQuery } from "../queries";
import { useAuthStore } from "../stores";
import { getNativeAppVersionInfo } from "../utils/nativeBridge";
import "../features/settings/preferences.css";

const groups = [
  ["account"],
  ["notifications", "timer", "motion", "theme"],
  ["privacy", "about"],
] as const;

function useVersion() {
  return useQuery({ queryKey: ["settings", "appVersion"], queryFn: getNativeAppVersionInfo, staleTime: Infinity }).data;
}

/** 목록에서는 저장된 설정과 기기 정보만 읽고 변경하지 않는다. */
function SettingsIndex() {
  const { goPage } = useAppNavigation();
  const provider = useAuthStore(state => state.provider);
  const { notificationSettingsQuery: notifications } = useNotificationSettingsQuery();
  const version = useVersion();
  const { preset } = useDayloStyle();
  const { focus, rest } = useTimerPreferences();
  const minute = (value: number | null) => value ? value + "분" : "–";
  const values = {
    account: provider ? { apple: "Apple", google: "Google" }[provider] : "로그인 중",
    notifications: notifications.data ? (notifications.data.pushEnabled ? "켜짐" : "꺼짐") : notifications.isError ? "확인 불가" : "…",
    timer: focus || rest ? minute(focus) + " / " + minute(rest) : "미설정",
    motion: "기기 설정",
    theme: styleNames[preset],
    privacy: "",
    about: version?.platform === "web" ? "웹" : version?.appVersion,
  };
  return <nav aria-label="설정 메뉴">
    {groups.map(keys => <div className="pref-group" key={keys[0]}>
      {keys.map(key => <button type="button" className="pref-row" key={key} onClick={() => goPage("/settings/" + key)}>
        <span>{settingsTitles[key]}</span>
        <span className="pref-value">{values[key]}</span>
        <FiChevronRight aria-hidden />
      </button>)}
    </div>)}
  </nav>;
}

function DeviceInfo({ motion }: { motion: boolean }) {
  const version = useVersion();
  const app = version?.platform === "web" ? "웹 버전" : version?.appVersion ?? "확인 불가";
  const haptic = version?.capabilities?.includes("haptics") ? "지원" : "미지원";
  return <div className="pref-group">
    {motion ? <>
      <div className="pref-row">기기 햅틱<span className="pref-value">{version ? haptic : "…"}</span></div>
      <div className="pref-row">동작 줄이기<span className="pref-value">기기 설정에 따름</span></div>
    </> : <>
      <div className="pref-row">Daylo<span className="pref-value">{version ? app : "버전 확인 중…"}</span></div>
      {version?.webUiVersion && <div className="pref-row">웹 버전<span className="pref-value">{version.webUiVersion}</span></div>}
    </>}
  </div>;
}

/** 추천에 사용할 완료 기록의 범위와 외부 전송 여부를 설정 옆에 안내한다. */
function HistoryPrivacy() {
  const { enabled, setEnabled } = useHistoryPreference();
  const [failed, setFailed] = useState(false);
  return <>
    <h2 className="pref-label">Thinking Space</h2>
    <section className="pref-group">
      <button type="button" role="switch" className="pref-row notification-switch"
        aria-checked={enabled} aria-describedby="history-privacy-description"
        onClick={() => setFailed(!setEnabled(!enabled))}>
        완료 기록으로 할 일 추천
        <span aria-hidden="true" />
      </button>
      <div className="pref-block">
        <p id="history-privacy-description">이 기기에서 생각을 정리할 때 이전에 완료한 할 일을 제안해요. 추천에 쓰는 과거 기록은 OpenAI에 보내지 않아요.</p>
        {failed && <div className="pref-danger" role="alert">설정을 저장하지 못했어요. 다시 시도해 주세요.</div>}
      </div>
    </section>
  </>;
}

function PrivacyInfo() {
  const { goPage } = useAppNavigation();
  return <>
    <ActivityPrivacy />
    <HistoryPrivacy />
    <h2 className="pref-label">OpenAI에 보내는 정보</h2>
    <section className="pref-group">
      <div className="pref-block">Thinking Space<p>정리를 요청한 입력 원문</p></div>
      <div className="pref-block">AI로 나누기<p>선택한 할 일의 제목만 보내요.</p></div>
      <div className="pref-block">하루 회고<p>선택한 날짜의 생각 원문, 할 일과 완료 상태, 집중 시간, 완료한 페이지 수와 이월 건수, 이전 30일 동안 하고 싶다고 쓴 문구 일부</p></div>
    </section>
    <h2 className="pref-label">기록 관리</h2>
    <section className="pref-group">
      <div className="pref-block">AI로 나누기 제안<p>같은 요청을 다시 시도할 때 기존 제안을 24시간 동안 재사용해요. 적용한 하위 할 일은 그대로 남아요.</p></div>
      <div className="pref-block">저장된 기록<p>활동 기록에서 날짜를 선택하면 생각 원문과 회고를 볼 수 있어요. 계정을 삭제하면 회고와 이월 내역도 함께 삭제돼요.</p></div>
      <button className="pref-row pref-action" onClick={() => goPage("/settings/account")}>계정 관리<FiChevronRight /></button>
    </section>
  </>;
}

/** 화면 제목과 뒤로 가기는 공통 오버레이가 담당한다. */
export function SettingsPage({ forcedPathname }: { forcedPathname?: string }) {
  const location = useLocation();
  const section = settingsSection(forcedPathname ?? location.pathname);
  return <div key={section} className="preferences">
    {!section && <SettingsIndex />}
    {section === "notifications" && <SettingsNotificationsView />}
    {section === "account" && <SettingsAccountView />}
    {section === "timer" && <TimerPreferences />}
    {section === "motion" && <DeviceInfo motion />}
    {section === "theme" && <StylePicker />}
    {section === "privacy" && <PrivacyInfo />}
    {section === "about" && <DeviceInfo motion={false} />}
  </div>;
}
