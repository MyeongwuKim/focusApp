import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { assertCurrentAuthSession, captureAuthSession, isCurrentAuthSession } from "../../api/authSession";
import { controlFlow, startFlow, stopTodoFocus, type DailyLogPayload } from "../../api/dailyLogApi";
import type { DayloExecutionQuery, FlowAction, FlowStateFragment } from "../../graphql/generated";
import { dailyLogByDateQueryKey, dayloExecutionQueryKey, syncExternalDailyLogPayload } from "../../queries/daily-log";
import { toast } from "../../stores";
import { getUserFacingErrorMessage } from "../../utils/errorMessage";
import { endNativeFocusLiveActivity } from "../../utils/nativeBridge";
import { cancelNativeTargetFocusNotification, cancelNativeTodoNotifications } from "../../utils/notifications";
import { dayloExecutionOptions } from "./dayloExecutionQuery";
import { requestId } from "./requestId";

type Command =
  | { kind: "start"; dateKey: string; pageId: string; expectedRevision: number }
  | { kind: "stopFocus"; dateKey: string; todoId: string; expectedRevision: number }
  | { kind: "control"; dateKey: string; flow: FlowStateFragment; action: FlowAction };

/** 실행 상태는 탐색 중인 날짜와 분리한다. 로그인 교체 시 전역 QueryClient가 이전 캐시를 비운다. */
export function useDayloExecution(active: boolean) {
  const client = useQueryClient();
  const key = dayloExecutionQueryKey;
  const session = captureAuthSession();
  const query = useQuery({ ...dayloExecutionOptions, enabled: active });
  const flow = query.data?.activeFlow;
  const timer = query.data?.activeTimer;
  const pending = useIsMutating({ mutationKey: key }) > 0;

  /** 이전 조회를 취소하고 확정 응답을 먼저 보여준다. 뒤이어 다른 세션이 시작됐으면 그 상태를 유지한다. */
  async function commitFlow(next: DayloExecutionQuery["activeFlow"], sourceId?: string) {
    await client.cancelQueries({ queryKey: key });
    assertCurrentAuthSession(session);
    client.setQueryData<DayloExecutionQuery>(key, previous => {
      const known = previous?.activeFlow;
      if (known && known.sessionId !== (sourceId ?? next?.sessionId)) return previous;
      if (known && next && (known.version > next.version || known.revision > next.revision)) return previous;
      return { ...previous, activeFlow: next };
    });
  }

  const mutation = useMutation({
    mutationKey: key, retry: false, networkMode: "always", gcTime: 0,
    mutationFn: async (command: Command) => {
      assertCurrentAuthSession(session);
      const { dateKey } = command;
      const id = requestId();
      if (command.kind === "start") {
        const started = await startFlow({ dateKey, pageId: command.pageId, expectedRevision: command.expectedRevision, requestId: id });
        assertCurrentAuthSession(session);
        await commitFlow(started);
        return;
      }

      const focus = command.kind === "stopFocus";
      const result = focus
        ? { dailyLog: await stopTodoFocus({ dateKey, todoId: command.todoId, expectedRevision: command.expectedRevision, requestId: id }) }
        : await controlFlow({
            sessionId: command.flow.sessionId, version: command.flow.version, currentTodoId: command.flow.currentTodoId,
            action: command.action, expectedRevision: command.flow.revision, requestId: id,
          });

      assertCurrentAuthSession(session);
      const log = result.dailyLog;
      await syncExternalDailyLogPayload(client, log);
      assertCurrentAuthSession(session);
      if (focus) await client.cancelQueries({ queryKey: key });
      else if ("flow" in result) await commitFlow(result.flow, command.flow.sessionId);
      assertCurrentAuthSession(session);
      const latest = client.getQueryData<DailyLogPayload>(dailyLogByDateQueryKey(dateKey));
      if (latest?.revision !== log.revision || log.dateKey !== dateKey) return;

      // 지연 응답으로 새 타이머를 끄지 않도록 확정한 원래 UUID·날짜에만 종료 신호를 보낸다.
      if (focus || command.action === "COMPLETE") {
        const target = { dateKey, todoId: focus ? command.todoId : command.flow.currentTodoId };
        const saved = latest?.todos.find(item => item.id === target.todoId);
        // 재전송 응답은 처리 당시가 아닌 최신 날짜 기록일 수 있다.
        if (!saved || (focus ? !!saved.startedAt : !saved.done)) return;
        if (focus) {
          // 재조회가 실패해도 같은 날짜의 보류된 페이지 실행은 최신 revision으로 재개할 수 있다.
          client.setQueryData<DayloExecutionQuery>(key, previous => {
            const activeTimer = previous?.activeTimer;
            if (activeTimer?.dateKey !== dateKey || activeTimer.todoId !== target.todoId) return previous;
            const activeFlow = previous?.activeFlow;
            return {
              activeTimer: null,
              activeFlow: activeFlow?.dateKey === dateKey && activeFlow.paused && activeFlow.revision < (log.revision ?? 0)
                ? { ...activeFlow, revision: log.revision! } : activeFlow,
            };
          });
          cancelNativeTargetFocusNotification(target);
        } else cancelNativeTodoNotifications(target);
        endNativeFocusLiveActivity({ ...target, revision: log.revision });
      }
      if ("flow" in result && !result.flow && result.skippedCount && !focus && command.action !== "STOP") {
        toast.positive(`건너뛴 할 일 ${result.skippedCount}개가 남았어요.`, "페이지 실행 종료");
      }
    },
    onError: (error, command) => {
      if (!isCurrentAuthSession(session)) return;
      toast.error(getUserFacingErrorMessage(error, "실행 상태를 다시 확인해 주세요."));
      void client.invalidateQueries({ queryKey: dailyLogByDateQueryKey(command.dateKey), exact: true });
    },
    // 시작·상태 경합·응답 유실도 포함해 서버가 확정한 현재 대상만 다음 동작에 사용한다.
    onSettled: () => {
      if (isCurrentAuthSession(session)) void client.invalidateQueries({ queryKey: key });
    },
  });

  /** 화면 전환 중의 중복 입력도 같은 계정에서 한 번만 보낸다. */
  async function send(command: Command) {
    if (!active || !isCurrentAuthSession(session) || client.isMutating({ mutationKey: key })) return false;
    try {
      await mutation.mutateAsync(command);
      return isCurrentAuthSession(session);
    } catch {
      return false;
    }
  }

  /** 페이지 메뉴를 연 시점의 날짜와 실제 페이지 ID를 고정한다. */
  function start(dateKey: string, pageId: string, expectedRevision: number) {
    return send({ kind: "start", dateKey, pageId, expectedRevision });
  }

  /** 현재 화면이 바뀌어도 서버가 반환한 실행 세션과 대상 ID만 조작한다. */
  function control(action: FlowAction) {
    if (!flow) return Promise.resolve(false);
    return send({ kind: "control", dateKey: flow.dateKey, flow, action });
  }

  /** 일반 완료와 구분해 현재 집중만 종료한다. */
  function stopFocus(dateKey: string, todoId: string, expectedRevision: number) {
    return send({ kind: "stopFocus", dateKey, todoId, expectedRevision });
  }

  return { flow, timer, pending, start, control, stopFocus };
}
