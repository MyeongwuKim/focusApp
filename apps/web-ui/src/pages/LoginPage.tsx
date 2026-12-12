import { useEffect, useRef, useState } from "react";
import googleMark from "../assets/google-sign-in.svg";
import { LoginFlow } from "../features/thinking-space/LoginFlow";
import "./loginPage.css";
import { captureAuthSession, isCurrentAuthSession } from "../api/authSession";
import { requestNativeLogin } from "../api/nativeLogin";
import { useAuthStore, type AuthProvider } from "../stores/useAuthStore";
import { toast } from "../stores/useToastStore";
import { getNativePlatform, isNativeWebViewRuntime } from "../utils/runtimeEnvironment";
import "../features/daylo/daylo.css";
import alignIcon from "../../../mobile/assets/images/daylo-launch.svg";

const providers = {
  apple: { name: "Apple" },
  google: { name: "Google" },
};

/** iOS에서만 네이티브 인증을 시작한다. 구버전 앱은 Apple 로그인을 그대로 지원한다. */
export function LoginPage() {
  const [pending, setPending] = useState<AuthProvider | null>(null);
  const activeRequest = useRef<AbortController | null>(null);
  const isIOS = isNativeWebViewRuntime() && getNativePlatform() === "ios";
  const googleAvailable = isIOS && window.__HYBRID_GOOGLE_LOGIN__ === true;

  useEffect(() => () => activeRequest.current?.abort(), []);

  async function login(provider: AuthProvider) {
    if (!isIOS || activeRequest.current) return;
    const controller = new AbortController();
    const session = captureAuthSession();
    activeRequest.current = controller;
    setPending(provider);
    try {
      const token = await requestNativeLogin(provider, controller.signal);
      if (controller.signal.aborted || !isCurrentAuthSession(session)) return;
      useAuthStore.getState().startNativeSession(provider, token, session.apiScope);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      if (controller.signal.aborted || !isCurrentAuthSession(session) || code.includes("CANCEL")) return;
      if (code === "ACCOUNT_LINK_REQUIRED") {
        toast.error("같은 이메일의 기존 계정이 있어요. 계정 연결이 필요합니다.");
      } else {
        toast.error(`${providers[provider].name} 로그인에 실패했어요. 잠시 후 다시 시도해 주세요.`);
      }
    } finally {
      activeRequest.current = null;
      if (!controller.signal.aborted) setPending(null);
    }
  }

  return (
    <main className="app-root daylo-root">
      <section className="daylo-shell daylo-login-shell">
        <div className="daylo-login-content">
          <div className="daylo-login-brand" aria-label="Daylo">
            <img src={alignIcon} alt="" width={44} height={44} />
            <span>Daylo</span>
          </div>
          <h1 className="sr-only">로그인</h1>
          <div className="daylo-login-preview">
            <LoginFlow paused={pending !== null} />
          </div>
          {!isIOS ? (
            <p className="daylo-login-note">Daylo iOS 앱에서 로그인해 주세요.</p>
          ) : (
            <div className="daylo-login-actions">
              {(["apple", "google"] as const).map(provider => {
                if (provider === "google" && !googleAvailable) return null;
                const { name } = providers[provider];
                return (
                  <button key={provider} type="button" className={`daylo-login-button daylo-login-button--${provider}`}
                    onClick={() => void login(provider)} disabled={pending !== null} aria-busy={pending === provider}>
                    {provider === "apple" ? <span className="daylo-login-apple-mark" aria-hidden /> :
                      <img src={googleMark} alt="" width={20} height={20} />}
                    {pending === provider ? `${name} 로그인 중…` : `${name}로 로그인`}
                  </button>
                );
              })}
              {!googleAvailable && <p className="daylo-login-note">Google 로그인은 앱 업데이트 후 사용할 수 있어요.</p>}
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
