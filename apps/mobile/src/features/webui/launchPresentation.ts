import type { WebUiVersionProgress } from "./webUiVersionWorker";

/** 전송량을 알 수 없는 단계에서는 문구만 보여 주고 WebView를 기다릴 때는 심볼만 남긴다. */
export function launchPresentation(status: WebUiVersionProgress) {
  if (typeof status === "string") {
    const labels = {
      "초기 번들 준비중...": "",
      "버전 체크중...": "버전 확인 중",
      "앱 번들 설치중...": "업데이트 다운로드 중",
      "앱 시작중...": "",
    };
    return { label: labels[status], percent: null };
  }
  if (status.phase !== "download") {
    return { label: status.phase === "verify" ? "파일 확인 중" : "압축 해제 중", percent: null };
  }
  const { receivedBytes, totalBytes } = status;
  const percent = totalBytes !== null && Number.isFinite(totalBytes) && totalBytes > 0 &&
    receivedBytes >= 0 && receivedBytes <= totalBytes
    ? Math.floor(receivedBytes * 100 / totalBytes) : null;
  return { label: "업데이트 다운로드 중", percent };
}
