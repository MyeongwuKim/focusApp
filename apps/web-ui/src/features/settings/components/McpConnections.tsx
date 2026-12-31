import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { captureAuthSession, isCurrentAuthSession, type AuthSessionSnapshot } from "../../../api/authSession";
import { disconnect, listConnections, type McpConnection } from "../../../api/mcpConnections";
import { confirm, toast, useAuthStore } from "../../../stores";

const date = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "medium" });
const labels: Record<string, string> = {
  "tasks:read": "할 일 조회", "tasks:create": "할 일 추가", "notes:write": "메모 저장",
};

/** 같은 계정의 여러 동의를 날짜와 권한으로 구별한다. 확인창을 연 뒤 계정이 바뀌면 해제를 중단한다. */
export function McpConnections({ disabled }: { disabled: boolean }) {
  const client = useQueryClient();
  const user = useAuthStore(state => state.user?.id);
  const session = captureAuthSession();
  const queryKey = ["mcp-connections", session.generation, user];
  const list = useQuery({
    queryKey, enabled: !!user, gcTime: 0, staleTime: 0, retry: false,
    queryFn: ({ signal }) => listConnections(session, signal),
    meta: { skipGlobalErrorToast: true },
  });
  const revoke = useMutation({
    retry: false, gcTime: 0, networkMode: "always",
    mutationFn: ({ id, owner }: { id: string; owner: AuthSessionSnapshot }) => disconnect(owner, id),
    onSettled: async (_, error, { owner }) => {
      if (!isCurrentAuthSession(owner)) return;
      if (error) toast.error("해제 여부를 확인하지 못했어요. 연결 목록을 다시 확인해 주세요.");
      else toast.positive("ChatGPT 연결을 해제했어요.");
      await client.invalidateQueries({ queryKey });
    },
  });

  async function ask(row: McpConnection) {
    const answer = await confirm({
      title: "ChatGPT 연결을 해제할까요?",
      message: date.format(new Date(row.createdAt)) + "에 연결한 ChatGPT의 접근을 중단해요. 저장된 기록과 다른 연결은 유지돼요.",
      buttons: [{ label: "취소", value: "cancel" }, { label: "해제", value: "revoke", tone: "danger" }],
    });
    if (answer === "revoke" && isCurrentAuthSession(session)) revoke.mutate({ id: row.id, owner: session });
  }

  if (!user || list.data === null || list.data?.length === 0 && !list.isError) return null;
  return <>
    <h2 className="pref-label">ChatGPT 연결 관리</h2>
    <section className="pref-group" aria-label="ChatGPT 연결">
      {list.isPending ? <div className="pref-row" role="status">연결 확인 중…</div>
        : list.isError ? <button type="button" className="pref-row pref-action" disabled={list.isFetching}
          onClick={() => void list.refetch()}>연결 목록 다시 불러오기</button>
        : list.data.map(row => {
          const created = date.format(new Date(row.createdAt));
          const busy = revoke.isPending && revoke.variables.id === row.id;
          return <div key={row.id} className="pref-row pref-connection">
            <div>
              <span>{created} 연결</span>
              <p>{row.scopes.map(scope => labels[scope] ?? "기타 권한").join(" · ")}</p>
              <p>{date.format(new Date(row.expiresAt))} 만료</p>
            </div>
            <button type="button" className="pref-danger" disabled={disabled || revoke.isPending || list.isFetching}
              aria-label={created + " 연결 해제"} onClick={() => void ask(row)}>{busy ? "해제 중…" : "해제"}</button>
          </div>;
        })}
    </section>
  </>;
}
