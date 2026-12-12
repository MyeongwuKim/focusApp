import { create } from "zustand";
import { persist } from "zustand/middleware";

type AuthUser = {
  id: string;
  email: string;
};

export type AuthProvider = "apple" | "google";

type AuthState = {
  token: string | null;
  user: AuthUser | null;
  provider: AuthProvider | null;
  apiOrigin: string | null;
};

type AuthActions = {
  setAuthToken: (token: string | null) => void;
  setAuthUser: (user: AuthUser | null) => void;
  startNativeSession: (provider: AuthProvider, token: string, apiOrigin: string) => void;
  setAuthApiOrigin: (apiOrigin: string | null) => void;
  clearAuth: () => void;
};

type AuthStore = AuthState & AuthActions;

export const useAuthStore = create<AuthStore>()(
  persist(
    (set) => ({
      token: null,
      user: null,
      provider: null,
      apiOrigin: null,
      setAuthToken: (token) => {
        const nextToken = token?.trim() || null;
        set((state) => ({
          token: nextToken,
          user: state.token === nextToken ? state.user : null,
          provider: state.token === nextToken ? state.provider : null,
          apiOrigin: nextToken ? state.apiOrigin : null,
        }));
      },
      setAuthUser: (user) => {
        set({ user });
      },
      // 토큰과 API 환경을 동시에 저장해 새 세션이 이전 사용자나 환경으로 검증되지 않게 한다.
      startNativeSession: (provider, token, apiOrigin) => {
        set({ provider, token, apiOrigin, user: null });
      },
      setAuthApiOrigin: (apiOrigin) => {
        set({ apiOrigin: apiOrigin?.trim() || null });
      },
      clearAuth: () => {
        set({
          token: null,
          user: null,
          provider: null,
          apiOrigin: null,
        });
      },
    }),
    {
      name: "focus-web-auth",
      // 이전 로그인 방식의 세션도 서버 검증을 거치되 지원하지 않는 제공자 이름은 노출하지 않는다.
      merge: (persisted, current) => {
        const stored = persisted as Partial<AuthState> | undefined;
        const provider = stored?.provider;
        return { ...current, ...stored, provider: provider === "google" || provider === "apple" ? provider : null };
      },
      partialize: (state) => ({
        token: state.token,
        user: state.user,
        provider: state.provider,
        apiOrigin: state.apiOrigin,
      }),
    }
  )
);

export const selectIsLoggedIn = (state: Pick<AuthState, "token">) => Boolean(state.token);
