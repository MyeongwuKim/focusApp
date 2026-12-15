/** 회고·이월·세분화·실행 요청을 구별하는 UUID를 생성한다. */
export function requestId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  // 비보안 컨텍스트의 WebView도 UUID 형식을 유지한다.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(bytes, (byte, i) => ([4, 6, 8, 10].includes(i) ? "-" : "") + byte.toString(16).padStart(2, "0")).join("");
}
