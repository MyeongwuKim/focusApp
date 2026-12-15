type Frame = { screenX: number; screenY: number; width: number; height: number };

/** 화면 아래에 붙어 WebView 폭을 덮는 키보드만 처리한다. 플로팅 키보드는 레이아웃을 밀지 않는다. */
export function webViewKeyboardOverlap(frame: Frame, x: number, y: number, width: number, height: number) {
  const bottom = y + height;
  if (height <= 0 || width <= 0 || frame.height <= 0 || frame.screenY + frame.height < bottom - 1 ||
      frame.screenX > x + 1 || frame.screenX + frame.width < x + width - 1) return 0;
  return Math.max(0, Math.min(height, bottom - frame.screenY));
}
