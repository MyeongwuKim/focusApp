import type { WebUiVersionProgress } from "./webUiVersionWorker";

/** 전송량을 알 수 없는 단계에서는 문구만 보여 주고 설치 성공과 일반 시작을 구분한다. */
export function launchPresentation(status: WebUiVersionProgress) {
  if (typeof status === "string") {
    const labels = {
      "초기 번들 준비중...": "",
      "버전 체크중...": "버전 확인 중",
      "앱 번들 설치중...": "업데이트 다운로드 중",
      "앱 시작중...": "",
      "업데이트 적용 완료": "업데이트 완료",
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

/** 다운로드를 네 등분해 한 줄씩 채우며 측정 전에는 빈 줄만 표시한다. */
export function noteProgress(percent: number | null, row: number) {
  return Math.max(0, Math.min(100, (percent ?? 0) * 4 - row * 100));
}

/** 숫자는 다운로드 중에만 표시하고, 파일을 받은 뒤에는 노트만 끝까지 채운다. */
export function noteTarget(status: WebUiVersionProgress, measured: number | null) {
  if (typeof status === "string") return status === "업데이트 적용 완료" ? 100 : 0;
  return status.phase === "download" ? measured : 100;
}

/** 한 프레임이 늦어져도 측정값을 넘거나 한 번에 끝까지 건너뛰지 않는다. */
export function advanceProgress(current: number, target: number, elapsedMs: number) {
  const step = Math.min(48, Math.max(0, elapsedMs)) / 4;
  return Math.min(target, current + step);
}
