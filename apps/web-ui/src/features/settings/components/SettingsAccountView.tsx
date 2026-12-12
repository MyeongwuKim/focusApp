import { useState } from "react";
import { FiChevronRight } from "react-icons/fi";
import { captureAuthSession, isCurrentAuthSession } from "../../../api/authSession";
import { deleteAccount, logout } from "../../../api/authApi";
import { useAppNavigation } from "../../../providers/AppNavigationProvider";
import { confirm, toast, useAuthStore } from "../../../stores";
import { getUserFacingErrorMessage } from "../../../utils/errorMessage";


/** 리뉴얼에서는 드로어가 없으므로 계정 설정에서 로그인 정보와 로그아웃을 함께 제공한다. */
export function SettingsAccountView() {
  const { goPage } = useAppNavigation();
  const [isDeleting, setIsDeleting] = useState(false);
  const user = useAuthStore(state => state.user);

  const handleDeleteAccount = async () => {
    if (isDeleting) {
      return;
    }

    const session = captureAuthSession();
    const accepted = await confirm({
      title: "계정을 삭제할까요?",
      message: "삭제하면 할 일, 생각 기록, 메모, 통계, 알림 설정이 함께 삭제되고 복구할 수 없어요.",
      buttons: [
        { label: "취소", value: "cancel", tone: "neutral" },
        { label: "삭제", value: "delete", tone: "danger" },
      ],
    });
    if (accepted !== "delete" || !isCurrentAuthSession(session)) {
      return;
    }

    setIsDeleting(true);
    try {
      await deleteAccount();
      toast.positive("계정 및 데이터가 삭제되었어요.", "삭제 완료");
      goPage("/login", { replace: true });
    } catch (error) {
      if (!isCurrentAuthSession(session)) return;
      const message = getUserFacingErrorMessage(error, "계정 삭제 중 오류가 발생했어요.");
      toast.error(message, "삭제 실패");
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <>
      <section className="pref-group">
        {user?.email && <div className="pref-row">이메일<span className="pref-value">{user.email}</span></div>}
        <button type="button" className="pref-row pref-action" disabled={isDeleting} onClick={async () => {
          const session = captureAuthSession();
          const accepted = await confirm({
            title: "로그아웃할까요?",
            buttons: [{ label: "취소", value: "cancel" }, { label: "로그아웃", value: "logout", tone: "primary" }],
          });
          if (accepted !== "logout" || !isCurrentAuthSession(session)) return;
          await logout();
          goPage("/login", { replace: true });
        }}>로그아웃<FiChevronRight /></button>
      </section>
      <section className="pref-group">
        <button type="button" className="pref-row pref-danger" disabled={isDeleting} onClick={handleDeleteAccount}>
          {isDeleting ? "계정 및 데이터 삭제 중…" : "계정 및 데이터 삭제"}
          <FiChevronRight />
        </button>
      </section>
    </>
  );
}
