export const settingsTitles = {
  account: "계정 관리",
  notifications: "알림 설정",
  timer: "집중 및 휴식 시간 설정",
  motion: "햅틱 및 애니메이션 설정",
  theme: "테마 설정",
  privacy: "AI 사용 및 개인정보 관리",
  about: "앱 정보",
} as const;

export function settingsSection(path: string) {
  return (Object.keys(settingsTitles) as Array<keyof typeof settingsTitles>)
    .find(key => path.replace(/\/+$/, "") === "/settings/" + key);
}

export function settingsTitle(path: string) {
  const key = settingsSection(path);
  return key ? settingsTitles[key] : "설정";
}

export const styleNames = {
  original: "Original",
  studio: "Studio",
  soft: "Soft Form",
  folio: "Folio",
} as const;
