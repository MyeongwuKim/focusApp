type RecoveryOptions = {
  initialState: string;
  invalidate: () => void;
  remount: (generation: number) => void;
  /** 로딩 중이거나 신뢰된 문서가 아니어서 요청을 보내지 않았다면 false. */
  probe: (id: number) => boolean;
  failed: () => void;
};

const PROBE_WAIT_MS = 3000;
const REMOUNT_COOLDOWN_MS = 30_000;
const RECOVERY_LOAD_TIMEOUT_MS = 15_000;

/** 프로세스 종료 또는 백그라운드 복귀 후 두 번의 무응답을 확인하면 활성 상태에서 WebView를 교체한다. */
export function createWebViewRecovery(options: RecoveryOptions) {
  let state = options.initialState;
  let generation = 0;
  let status: "live" | "pending" | "failed" = "live";
  let retryAfter = 0;
  let needsProbe = state === "background";
  let sequence = 0;
  let probeId: number | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let loadingReplacement = false;
  let loadTimer: ReturnType<typeof setTimeout> | undefined;

  function cancelProbe() {
    clearTimeout(timer);
    probeId = null;
  }

  // 교체된 뷰에서 실제 로드가 시작된 후 연속으로 활성화된 시간만 센다.
  function watchLoad() {
    if (state === "active" && loadTimer === undefined) {
      loadTimer = setTimeout(loadFailed, RECOVERY_LOAD_TIMEOUT_MS);
    }
  }

  function pauseLoadTimer() {
    clearTimeout(loadTimer);
    loadTimer = undefined;
  }

  function finishLoad() {
    pauseLoadTimer();
    loadingReplacement = false;
  }

  /** 로드 오류 직후 따라오는 onLoadEnd가 준비 상태를 되살리지 않도록 차단한다. */
  function loadFailed() {
    if (status !== "live") return;
    cancelProbe();
    finishLoad();
    status = "failed";
    options.invalidate();
    options.failed();
  }

  // 첫 응답이 늦더라도 받아들이도록 같은 번호로 한 번만 다시 확인한다.
  function probe(id: number, second = false) {
    if (!options.probe(id)) {
      cancelProbe();
      return;
    }
    timer = setTimeout(() => {
      if (probeId !== id) return;
      if (second) terminated();
      else probe(id, true);
    }, PROBE_WAIT_MS);
  }

  function restore() {
    if (status !== "pending" || state !== "active") return;
    // 새 프로세스까지 즉시 종료되면 자동 교체를 멈추고 수동 재시도를 안내한다.
    const now = Date.now();
    if (now < retryAfter) {
      status = "failed";
      options.failed();
      return;
    }
    status = "live";
    retryAfter = now + REMOUNT_COOLDOWN_MS;
    options.remount(++generation);
  }

  /** 앱이 비활성 상태여도 종료된 문서의 인증과 준비 상태는 즉시 폐기한다. */
  function terminated() {
    if (status !== "live") return;
    cancelProbe();
    finishLoad();
    status = "pending";
    options.invalidate();
    restore();
  }

  /** 실제 백그라운드 복귀를 검사하고, 검사 중 비활성화되면 다음 활성화 때 새 요청을 보낸다. */
  function stateChanged(next: string) {
    state = next;
    if (state !== "active") {
      if (state === "background" || probeId !== null) needsProbe = true;
      cancelProbe();
      pauseLoadTimer();
      return;
    }
    if (status !== "live") restore();
    else if (loadingReplacement) watchLoad();
    else if (needsProbe) {
      probeId = ++sequence;
      probe(probeId);
    }
    needsProbe = false;
  }

  return {
    /** React가 새 뷰를 마운트하기 전에 도착하는 이전 뷰 콜백도 거른다. */
    isCurrent: (key: number) => status === "live" && key === generation,
    stateChanged,
    terminated,
    /** 같은 뷰에서 새 문서를 로드하면 기존 인증과 응답 대기를 함께 해제한다. */
    loadStarted() {
      if (status !== "live") return;
      cancelProbe();
      finishLoad();
      if (generation > 0) {
        loadingReplacement = true;
        watchLoad();
      }
      options.invalidate();
    },
    loadSucceeded: finishLoad,
    loadFailed,
    acknowledged(id: unknown) {
      if (id === probeId) cancelProbe();
    },
    retry() {
      if (status !== "failed") return;
      retryAfter = 0;
      status = "pending";
      restore();
    },
    dispose() {
      cancelProbe();
      finishLoad();
    },
  };
}
