import { reactWithPip } from "../../../daylo/pipReaction";
import { readTimerDefaults } from "../../../settings/timerDefaults";
import { captureAuthSession, isCurrentAuthSession } from "../../../../api/authSession";
import { useRef, type MutableRefObject } from "react";
import { FiCheckCircle, FiClock, FiRotateCcw, FiTarget, FiTrash2 } from "react-icons/fi";
import { actionSheet, confirm, toast } from "../../../../stores";
import { getUserFacingErrorMessage } from "../../../../utils/errorMessage";
import { formatDateKey } from "../../../../utils/holidays";
import { cancelNativeTodoNotifications } from "../../../../utils/notifications";
import {
  endNativeFocusLiveActivity,
  startNativeFocusLiveActivity,
  updateNativeFocusLiveActivity,
  type NativeFocusLiveActivityPayload,
} from "../../../../utils/nativeBridge";
import type { TaskItem } from "../../types";

type DailyLogWithTodos = {
  revision?: number;
  todos: Array<{
    id: string;
    content: string;
    done: boolean;
    order: number;
    startedAt: string | null;
    scheduledStartAt: string | null;
    targetFocusMinutes: number | null;
    muteReminderDateKey: string | null;
    pausedAt: string | null;
    completedAt: string | null;
    deviationSeconds: number;
    actualFocusSeconds: number | null;
  }>;
} | null;

type DateTaskAction = "start" | "pause" | "resume" | "complete";

function toEpochMillis(value: string | null) {
  if (!value) {
    return null;
  }

  const epoch = new Date(value).getTime();
  return Number.isFinite(epoch) ? epoch : null;
}

function buildFocusLiveActivityPayload(
  dateKey: string,
  todo: NonNullable<DailyLogWithTodos>["todos"][number]
): NativeFocusLiveActivityPayload | null {
  const startedAtMs = toEpochMillis(todo.startedAt);
  if (!startedAtMs || todo.done) {
    return null;
  }

  const pausedAtMs = toEpochMillis(todo.pausedAt);
  const params = new URLSearchParams({
    date: dateKey,
    todoId: todo.id,
  });

  return {
    todoId: todo.id,
    dateKey,
    title: todo.content,
    startedAtMs,
    deviationSeconds: Math.max(Math.floor(todo.deviationSeconds ?? 0), 0),
    pausedAtMs,
    isPaused: Boolean(pausedAtMs),
    targetFocusMinutes: todo.targetFocusMinutes ?? null,
    deepLinkPath: `/date-tasks?${params.toString()}`,
  };
}

/**
 * 서버가 반환한 할 일 상태를 iOS 실시간 현황에 반영한다.
 * 진행 중이거나 일시정지된 할 일은 같은 카드를 갱신하고, 삭제·완료된 할 일만 카드를 종료한다.
 */
export function syncNativeFocusLiveActivityFromLog(
  dateKey: string,
  nextLog: DailyLogWithTodos,
  taskId: string,
  updateOnly = false,
) {
  const todo = nextLog?.todos.find((item) => item.id === taskId);
  if (!todo) {
    endNativeFocusLiveActivity({ dateKey, todoId: taskId, revision: nextLog?.revision });
    return;
  }

  const payload = buildFocusLiveActivityPayload(dateKey, todo);
  if (!payload) {
    endNativeFocusLiveActivity({ dateKey, todoId: taskId, revision: nextLog?.revision });
    return;
  }

  payload.revision = nextLog?.revision;
  if (updateOnly || payload.isPaused) {
    updateNativeFocusLiveActivity(payload);
    return;
  }

  startNativeFocusLiveActivity(payload);
}

type UseDateTodosTaskActionsParams = {
  dateKey: string | null;
  items: TaskItem[];
  isRestActive: boolean;
  applyDailyLog: (nextLog: DailyLogWithTodos) => void;
  stopRestSessionRef: MutableRefObject<(input: { dateKey: string }) => Promise<DailyLogWithTodos>>;
  setActiveRestDurationMin: (value: number | null) => void;
  editingActualFocus: { taskId: string; initialMinutes: number; source: "completion" | "edit" } | null;
  setEditingActualFocus: (
    value: { taskId: string; initialMinutes: number; source: "completion" | "edit" } | null
  ) => void;
  editingScheduledStart: { taskId: string; initialTime: string } | null;
  setEditingScheduledStart: (value: { taskId: string; initialTime: string } | null) => void;
  editingTargetFocus: { taskId: string; initialMinutes: number } | null;
  setEditingTargetFocus: (value: { taskId: string; initialMinutes: number } | null) => void;
  addTodos: (input: {
    dateKey: string;
    items: Array<{ content: string; taskId?: string | null; scheduledStartAt?: string | null }>;
  }) => Promise<DailyLogWithTodos>;
  deleteTodo: (input: { dateKey: string; todoId: string }) => Promise<DailyLogWithTodos>;
  startTodo: (input: { dateKey: string; todoId: string }) => Promise<DailyLogWithTodos>;
  pauseTodo: (input: { dateKey: string; todoId: string }) => Promise<DailyLogWithTodos>;
  resumeTodo: (input: { dateKey: string; todoId: string }) => Promise<DailyLogWithTodos>;
  completeTodo: (input: { dateKey: string; todoId: string }) => Promise<DailyLogWithTodos>;
  resetTodo: (input: { dateKey: string; todoId: string }) => Promise<DailyLogWithTodos>;
  updateTodoActualFocus: (input: {
    dateKey: string;
    todoId: string;
    actualFocusSeconds: number;
  }) => Promise<DailyLogWithTodos>;
  updateTodoSchedule: (input: {
    dateKey: string;
    todoId: string;
    scheduledStartAt: string | null;
  }) => Promise<DailyLogWithTodos>;
  updateTodoTargetFocus: (input: {
    dateKey: string;
    todoId: string;
    targetFocusMinutes: number | null;
  }) => Promise<DailyLogWithTodos>;
  updateTargetFocusBaseline: (input: {
    todoId: string;
    targetFocusMinutes: number | null;
    startedAt: number | null;
    baselineActualFocusSeconds: number;
  }) => void;
  muteTodoReminderToday: (input: { dateKey: string; todoId: string }) => Promise<DailyLogWithTodos>;
  unmuteTodoReminder: (input: { dateKey: string; todoId: string }) => Promise<DailyLogWithTodos>;
};

export function useDateTodosTaskActions({
  dateKey,
  items,
  isRestActive,
  applyDailyLog,
  stopRestSessionRef,
  setActiveRestDurationMin,
  editingActualFocus,
  setEditingActualFocus,
  editingScheduledStart,
  setEditingScheduledStart,
  editingTargetFocus,
  setEditingTargetFocus,
  addTodos,
  deleteTodo,
  startTodo,
  pauseTodo,
  resumeTodo,
  completeTodo,
  resetTodo,
  updateTodoActualFocus,
  updateTodoSchedule,
  updateTodoTargetFocus,
  updateTargetFocusBaseline,
  muteTodoReminderToday,
  unmuteTodoReminder,
}: UseDateTodosTaskActionsParams) {
  const pendingTaskActionKeyRef = useRef<string | null>(null);

  const handleDateTaskAction = (taskId: string, action: DateTaskAction) => {
    if (!dateKey) {
      return;
    }

    const target = items.find((item) => item.id === taskId);
    if (!target) {
      return;
    }

    if (target.status === "done" && action !== "start") {
      return;
    }

    if (action === "start" || action === "resume") {
      const hasAnotherInProgress = items.some((item) => item.id !== taskId && item.status === "in_progress");
      if (hasAnotherInProgress) {
        toast.show({
          type: "error",
          title: "동시 진행 불가",
          message: "진행 중인 할일이 있어요.",
          duration: 2000,
        });
        return;
      }
    }

    const actionSession = captureAuthSession();
    const actionLockKey = `${dateKey}:${taskId}`;
    if (pendingTaskActionKeyRef.current) {
      return;
    }

    const runLockedTaskAction = (operation: () => Promise<void>) => {
      pendingTaskActionKeyRef.current = actionLockKey;
      void (async () => {
        try {
          await operation();
        } finally {
          if (pendingTaskActionKeyRef.current === actionLockKey) {
            pendingTaskActionKeyRef.current = null;
          }
        }
      })();
    };

    if (action === "pause") {
      runLockedTaskAction(async () => {
        try {
          const nextLog = await pauseTodo({ dateKey, todoId: taskId });
          if (!isCurrentAuthSession(actionSession)) return;
          applyDailyLog(nextLog);
          syncNativeFocusLiveActivityFromLog(dateKey, nextLog, taskId);
        } catch (error) {
          const message = getUserFacingErrorMessage(error, "할일 상태 업데이트 중 오류가 발생했어요.");
          toast.show({ type: "error", title: "업데이트 실패", message, duration: 2200 });
        }
      });
      return;
    }

    runLockedTaskAction(async () => {
      try {
        if (action === "start") {
          const todayKey = formatDateKey(new Date());
          if (dateKey > todayKey) {
            toast.show({
              type: "error",
              title: "시작할 수 없음",
              message: "미래 날짜의 할일은 날짜가 된 이후에 시작할 수 있어요.",
              duration: 2200,
            });
            return;
          }

          if (isRestActive) {
            await stopRestSessionRef.current({ dateKey });
            if (!isCurrentAuthSession(actionSession)) return;
            setActiveRestDurationMin(null);
          }
          const nextLog = await startTodo({ dateKey, todoId: taskId });
          if (!isCurrentAuthSession(actionSession)) return;
          applyDailyLog(nextLog);
          syncNativeFocusLiveActivityFromLog(dateKey, nextLog, taskId);
          return;
        }

        if (action === "resume") {
          const todayKey = formatDateKey(new Date());
          if (dateKey > todayKey) {
            toast.show({
              type: "error",
              title: "재개할 수 없음",
              message: "미래 날짜의 할일은 날짜가 된 이후에 재개할 수 있어요.",
              duration: 2200,
            });
            return;
          }

          if (isRestActive) {
            await stopRestSessionRef.current({ dateKey });
            if (!isCurrentAuthSession(actionSession)) return;
            setActiveRestDurationMin(null);
          }
          const nextLog = await resumeTodo({ dateKey, todoId: taskId });
          if (!isCurrentAuthSession(actionSession)) return;
          applyDailyLog(nextLog);
          syncNativeFocusLiveActivityFromLog(dateKey, nextLog, taskId);
          return;
        }

        if (action === "complete") {
          const nextLog = await completeTodo({ dateKey, todoId: taskId });
          if (!isCurrentAuthSession(actionSession)) return;
          cancelNativeTodoNotifications({ dateKey, todoId: taskId });
          applyDailyLog(nextLog);
          endNativeFocusLiveActivity({ dateKey, todoId: taskId, revision: nextLog?.revision });
          const completedTodo = nextLog?.todos.find((todo) => todo.id === taskId);
          const actualFocusSeconds = Math.max(completedTodo?.actualFocusSeconds ?? 0, 0);
          if (actualFocusSeconds === 0) {
            setEditingActualFocus({ taskId, initialMinutes: 0, source: "completion" });
          }
        }
      } catch (error) {
        const message = getUserFacingErrorMessage(error, "할일 상태 업데이트 중 오류가 발생했어요.");
        toast.show({ type: "error", title: "업데이트 실패", message, duration: 2200 });
      }
    });
  };

  /** Daylo 체크박스는 집중 기록 입력 모달 없이 완료를 확정하고, 서버 성공 여부를 Flip에 전달한다. */
  const toggleDayloTaskDone = async (taskId: string): Promise<boolean> => {
    if (!dateKey || pendingTaskActionKeyRef.current) return false;
    const target = items.find((item) => item.id === taskId);
    if (!target) return false;
    const actionSession = captureAuthSession();
    const lock = `${dateKey}:${taskId}`;
    pendingTaskActionKeyRef.current = lock;
    try {
      if (target.status === "done") {
        if (target.completedDurationMs || target.accumulatedMs) {
          const result = await confirm({ title: "완료를 취소할까요?", message: "할 일을 다시 열어도 이날의 집중 시간은 유지돼요.", buttons: [{label: "취소", value: "cancel"}, {label: "다시 열기", value: "reset"}] });
          if (result !== "reset") return false;
        }
        if (!isCurrentAuthSession(actionSession)) return false;
        const nextLog=await resetTodo({dateKey, todoId: taskId});
        if (!isCurrentAuthSession(actionSession)) return false;
        applyDailyLog(nextLog);
        endNativeFocusLiveActivity({ dateKey, todoId: taskId, revision: nextLog?.revision });
      } else {
        const nextLog=await completeTodo({dateKey, todoId: taskId});
        if (!isCurrentAuthSession(actionSession)) return false;
        applyDailyLog(nextLog);
        if (dateKey === formatDateKey(new Date()) && nextLog?.todos.some(todo => todo.id === taskId) &&
            nextLog.todos.every(todo => todo.done)) reactWithPip(dateKey, "goodnight");
        cancelNativeTodoNotifications({dateKey, todoId: taskId});
        endNativeFocusLiveActivity({ dateKey, todoId: taskId, revision: nextLog?.revision });
      }
      return true;
    } catch (error) {
      toast.error(getUserFacingErrorMessage(error, "할 일 상태를 바꾸지 못했어요."));
      return false;
    } finally {
      if (pendingTaskActionKeyRef.current === lock) pendingTaskActionKeyRef.current = null;
    }
  };

  const handleEditActualFocus = (taskId: string) => {
    if (!dateKey) {
      return;
    }

    const target = items.find((item) => item.id === taskId);
    if (!target || target.status !== "done") {
      return;
    }

    const initialMinutes = Math.max(Math.round((target.completedDurationMs ?? target.accumulatedMs) / 60000), 0);
    setEditingActualFocus({ taskId, initialMinutes, source: "edit" });
  };

  const handleSaveActualFocus = async (minutes: number) => {
    if (!dateKey || !editingActualFocus) {
      return;
    }

    if (!Number.isFinite(minutes) || minutes < 0) {
      toast.show({
        type: "error",
        title: "시간 형식 오류",
        message: "0분 이상의 숫자로 입력해 주세요.",
        duration: 2200,
      });
      return;
    }

    try {
      const nextLog = await updateTodoActualFocus({
        dateKey,
        todoId: editingActualFocus.taskId,
        actualFocusSeconds: Math.floor(minutes * 60),
      });
      applyDailyLog(nextLog);
      setEditingActualFocus(null);
      toast.show({
        type: "positive",
        title: "집중 시간 수정됨",
        message: "집중 시간을 업데이트했어요.",
        duration: 1800,
      });
    } catch (error) {
      const message = getUserFacingErrorMessage(error, "집중 시간 수정 중 오류가 발생했어요.");
      toast.show({
        type: "error",
        title: "수정 실패",
        message,
        duration: 2200,
      });
    }
  };

  const handleSaveScheduledStart = async (time: string) => {
    if (!dateKey || !editingScheduledStart) {
      return;
    }

    const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
    if (!timeMatch) {
      toast.show({
        type: "error",
        title: "시간 형식 오류",
        message: "시간은 HH:mm 형식으로 입력해 주세요.",
        duration: 2200,
      });
      return;
    }

    const [hour, minute] = time.split(":").map(Number);
    const [year, month, day] = dateKey.split("-").map(Number);
    const scheduled = new Date(year, month - 1, day, hour, minute, 0, 0);
    if (Number.isNaN(scheduled.getTime())) {
      toast.show({
        type: "error",
        title: "시간 형식 오류",
        message: "시작 시간을 확인해 주세요.",
        duration: 2200,
      });
      return;
    }

    const now = new Date();
    const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
      now.getDate()
    ).padStart(2, "0")}`;
    if (dateKey === todayKey && scheduled.getTime() <= now.getTime()) {
      toast.show({
        type: "error",
        title: "시간 선택 오류",
        message: "오늘 일정은 현재 시각 이후로 설정해 주세요.",
        duration: 2200,
      });
      return;
    }

    try {
      const nextLog = await updateTodoSchedule({
        dateKey,
        todoId: editingScheduledStart.taskId,
        scheduledStartAt: scheduled.toISOString(),
      });
      applyDailyLog(nextLog);
      setEditingScheduledStart(null);
      toast.show({
        type: "positive",
        title: "시작시간 설정됨",
        message: `${time}에 알림 기준 시간으로 저장했어요.`,
        duration: 1800,
      });
    } catch (error) {
      const message = getUserFacingErrorMessage(error, "시작시간 저장 중 오류가 발생했어요.");
      toast.show({
        type: "error",
        title: "설정 실패",
        message,
        duration: 2200,
      });
    }
  };

  const handleEditTargetFocus = (taskId: string) => {
    const target = items.find((item) => item.id === taskId);
    if (!target || target.status === "done" || target.status === "overdue") {
      return;
    }

    setEditingTargetFocus({
      taskId,
      initialMinutes: Math.max(target.targetFocusMinutes ?? readTimerDefaults().focus ?? 1, 1),
    });
  };

  const handleSaveTargetFocus = async (minutes: number | null) => {
    if (!dateKey || !editingTargetFocus) {
      return;
    }

    if (minutes !== null) {
      if (!Number.isFinite(minutes) || minutes < 1) {
        toast.show({
          type: "error",
          title: "설정 범위 오류",
          message: "목표 집중시간은 최소 1분부터 설정할 수 있어요.",
          duration: 2200,
        });
        return;
      }
    }

    try {
      const baselineTarget = items.find((item) => item.id === editingTargetFocus.taskId);
      const baselineActualFocusSeconds =
        baselineTarget && baselineTarget.startedAt
          ? Math.max(
              Math.floor((Date.now() - baselineTarget.startedAt) / 1000) -
                Math.max(Math.floor(baselineTarget.deviationSeconds ?? 0), 0),
              0
            )
          : 0;
      const nextLog = await updateTodoTargetFocus({
        dateKey,
        todoId: editingTargetFocus.taskId,
        targetFocusMinutes: minutes === null ? null : Math.floor(minutes),
      });
      applyDailyLog(nextLog);
      syncNativeFocusLiveActivityFromLog(dateKey, nextLog, editingTargetFocus.taskId);
      updateTargetFocusBaseline({
        todoId: editingTargetFocus.taskId,
        targetFocusMinutes: minutes === null ? null : Math.floor(minutes),
        startedAt: baselineTarget?.startedAt ?? null,
        baselineActualFocusSeconds,
      });
      setEditingTargetFocus(null);
      toast.show({
        type: "positive",
        title: minutes === null ? "목표시간 해제됨" : "목표시간 설정됨",
        message: minutes === null ? "목표 집중시간을 제거했어요." : `${Math.floor(minutes)}분 목표로 설정했어요.`,
        duration: 1800,
      });
    } catch (error) {
      const message = getUserFacingErrorMessage(error, "목표시간 저장 중 오류가 발생했어요.");
      toast.show({
        type: "error",
        title: "설정 실패",
        message,
        duration: 2200,
      });
    }
  };

  const handleDateAddTasks = async (
    nextItems: Array<{ label: string; taskId?: string | null; scheduledStartAt?: string | null }>
  ) => {
    if (!dateKey || nextItems.length === 0) {
      return false;
    }

    try {
      const beforeCount = items.length;
      const requestedCount = nextItems.filter((item) => item.label.trim().length > 0).length;
      const nextLog = await addTodos({
        dateKey,
        items: nextItems.map((item) => ({
          content: item.label,
          taskId: item.taskId ?? null,
          scheduledStartAt: item.scheduledStartAt ?? null,
        })),
      });
      applyDailyLog(nextLog);

      const afterCount = nextLog?.todos?.length ?? beforeCount;
      const addedCount = Math.max(afterCount - beforeCount, 0);
      const skippedCount = Math.max(requestedCount - addedCount, 0);

      if (requestedCount > 0 && addedCount === 0) {
        toast.show({
          type: "error",
          title: "중복 할일",
          message: "같은 할일은 하루에 한 번만 추가할 수 있어요.",
          duration: 2200,
        });
        return false;
      }

      if (skippedCount > 0) {
        toast.show({
          type: "positive",
          title: "일부만 추가됨",
          message: `중복된 ${skippedCount}개 항목을 제외하고 추가했어요.`,
          duration: 1800,
        });
      }
      return addedCount > 0;
    } catch (error) {
      console.error(error);
      toast.show({
        type: "error",
        title: "추가 실패",
        message: "할일을 추가하지 못했어요. 잠시 후 다시 시도해 주세요.",
        duration: 2200,
      });
      return false;
    }
  };

  const handleDateTaskMenuAction = async (taskId: string) => {
    const target = items.find((item) => item.id === taskId);
    if (!target) {
      return;
    }
    const now = new Date();
    const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(
      2,
      "0"
    )}`;
    const isReminderMutedToday = target.muteReminderDateKey === todayKey;
    const canToggleReminderMuteToday = dateKey === todayKey && target.status !== "done" && target.status !== "overdue";

    const canCompleteFromMenu = target.status === "overdue";
    const canReset = target.status === "in_progress" || target.status === "paused" || target.status === "done";
    const canClearSchedule = Boolean(target.scheduledStartAt);
    const canSetTargetFocus = target.status !== "done" && target.status !== "overdue";
    const canClearTargetFocus = canSetTargetFocus && Boolean(target.targetFocusMinutes);
    const actualFocusMinutes = Math.max(
      Math.round((target.completedDurationMs ?? target.accumulatedMs) / 60000),
      0
    );
    const resetLabel = "초기화";
    const resetDescription =
      target.status === "done" ? "시작 전 상태로 되돌려요." : "진행 기록을 초기화하고 시작 전 상태로 되돌려요.";

    const result = await actionSheet({
      title: target.label,
      message: "작업을 선택하세요",
      items: [
        ...(canCompleteFromMenu
          ? [
              {
                label: "완료 처리",
                value: "mark_done",
                tone: "primary" as const,
                icon: <FiCheckCircle size={14} />,
                description: "완료 상태로 바꿔요.",
              },
            ]
          : []),
        ...(canReset
          ? [
              {
                label: resetLabel,
                value: "mark_todo",
                tone: "muted" as const,
                icon: <FiRotateCcw size={14} />,
                description: resetDescription,
              },
            ]
          : []),
        ...(target.status === "done"
          ? [
              {
                label: "집중시간 수정",
                value: "actual_focus",
                tone: "primary" as const,
                icon: <FiClock size={14} />,
                description: `현재 ${actualFocusMinutes}분으로 기록되어 있어요.`,
              },
            ]
          : []),
        {
          label: "시작시간 설정",
          value: "schedule",
          tone: "primary",
          icon: <FiClock size={14} />,
          description: "알림 예정 시간을 설정해요.",
        },
        ...(canClearSchedule
          ? [
              {
                label: "시작시간 해제",
                value: "clear_schedule",
                tone: "muted" as const,
                icon: <FiClock size={14} />,
                description: "설정한 시작시간을 지워요.",
              },
            ]
          : []),
        ...(canSetTargetFocus
          ? [
              {
                label: "목표 집중시간 설정",
                value: "target_focus",
                tone: "primary" as const,
                icon: <FiTarget size={14} />,
                description: "최소 1분부터 설정할 수 있어요.",
              },
            ]
          : []),
        ...(canClearTargetFocus
          ? [
              {
                label: "목표 집중시간 해제",
                value: "clear_target_focus",
                tone: "muted" as const,
                icon: <FiTarget size={14} />,
                description: "설정한 목표시간을 지워요.",
              },
            ]
          : []),
        ...(canToggleReminderMuteToday
          ? [
              {
                label: isReminderMutedToday ? "오늘은 그만 해제" : "오늘은 그만",
                value: isReminderMutedToday ? "unmute_today" : "mute_today",
                tone: "muted" as const,
                icon: <FiClock size={14} />,
                description: isReminderMutedToday
                  ? "오늘 리마인드 제외를 해제해요."
                  : `오늘 하루 '${target.label}'의 리마인드 알림을 받지 않아요.`,
              },
            ]
          : []),
        {
          label: "삭제",
          value: "delete",
          tone: "danger",
          icon: <FiTrash2 size={14} />,
          description: "이 할일을 목록에서 지워요.",
        },
      ],
    });

    if (result === "mark_done") {
      handleDateTaskAction(taskId, "complete");
      return;
    }

    if (result === "mark_todo") {
      if (!dateKey) {
        return;
      }

      try {
        const nextLog = await resetTodo({ dateKey, todoId: taskId });
        applyDailyLog(nextLog);
        endNativeFocusLiveActivity({ dateKey, todoId: taskId, revision: nextLog?.revision });
        toast.show({
          type: "positive",
          title: "초기화됨",
          message: "할일이 시작 전 상태로 되돌아갔어요.",
          duration: 1800,
        });
      } catch (error) {
        const message = getUserFacingErrorMessage(error, "할일 상태 업데이트 중 오류가 발생했어요.");
        toast.show({ type: "error", title: "업데이트 실패", message, duration: 2200 });
      }
      return;
    }

    if (result === "actual_focus") {
      handleEditActualFocus(taskId);
      return;
    }

    if (result === "schedule") {
      if (target.status === "done" || target.status === "overdue") {
        toast.show({
          type: "error",
          title: "설정 불가",
          message: "완료/미완료 상태에서는 시작시간을 설정할 수 없어요.",
          duration: 2200,
        });
        return;
      }

      const initialDate = target.scheduledStartAt ? new Date(target.scheduledStartAt) : new Date();
      const initialTime = `${String(initialDate.getHours()).padStart(2, "0")}:${String(
        initialDate.getMinutes()
      ).padStart(2, "0")}`;
      setEditingScheduledStart({ taskId, initialTime });
      return;
    }

    if (result === "clear_schedule") {
      if (!dateKey) {
        return;
      }

      try {
        const nextLog = await updateTodoSchedule({
          dateKey,
          todoId: taskId,
          scheduledStartAt: null,
        });
        applyDailyLog(nextLog);
        toast.show({
          type: "positive",
          title: "시작시간 해제됨",
          message: "설정한 시작시간을 제거했어요.",
          duration: 1800,
        });
      } catch (error) {
        const message = getUserFacingErrorMessage(error, "시작시간 해제 중 오류가 발생했어요.");
        toast.show({
          type: "error",
          title: "해제 실패",
          message,
          duration: 2200,
        });
      }
      return;
    }

    if (result === "target_focus") {
      handleEditTargetFocus(taskId);
      return;
    }

    if (result === "clear_target_focus") {
      if (!dateKey) {
        return;
      }
      try {
        const nextLog = await updateTodoTargetFocus({
          dateKey,
          todoId: taskId,
          targetFocusMinutes: null,
        });
        applyDailyLog(nextLog);
        syncNativeFocusLiveActivityFromLog(dateKey, nextLog, taskId);
        updateTargetFocusBaseline({
          todoId: taskId,
          targetFocusMinutes: null,
          startedAt: null,
          baselineActualFocusSeconds: 0,
        });
        toast.show({
          type: "positive",
          title: "목표시간 해제됨",
          message: "설정한 목표 집중시간을 제거했어요.",
          duration: 1800,
        });
      } catch (error) {
        const message = getUserFacingErrorMessage(error, "목표시간 해제 중 오류가 발생했어요.");
        toast.show({
          type: "error",
          title: "해제 실패",
          message,
          duration: 2200,
        });
      }
      return;
    }

    if (result === "delete") {
      if (!dateKey) {
        return;
      }

      if (target.status === "done") {
        const confirmed = await confirm({
          title: "완료한 할일을 삭제할까요?",
          message: "삭제하면 기록한 시간도 사라져요.",
          buttons: [
            { label: "취소", value: "cancel", tone: "neutral" },
            { label: "삭제", value: "delete", tone: "danger" },
          ],
        });

        if (confirmed !== "delete") {
          return;
        }
      }

      try {
        const nextLog = await deleteTodo({ dateKey, todoId: taskId });
        cancelNativeTodoNotifications({ dateKey, todoId: taskId });
        applyDailyLog(nextLog);
        endNativeFocusLiveActivity({ dateKey, todoId: taskId, revision: nextLog?.revision });
        toast.show({
          type: "positive",
          title: "삭제됨",
          message: "할일을 삭제했어요.",
          duration: 1800,
        });
      } catch (error) {
        const message = getUserFacingErrorMessage(error, "할일 삭제 중 오류가 발생했어요.");
        toast.show({ type: "error", title: "삭제 실패", message, duration: 2200 });
      }
    }

    if (result === "mute_today") {
      if (!dateKey) {
        return;
      }
      try {
        const nextLog = await muteTodoReminderToday({
          dateKey,
          todoId: taskId,
        });
        applyDailyLog(nextLog);
        toast.show({
          type: "positive",
          title: "오늘 리마인드 중지",
          message: "이 할일은 오늘 알림에서 제외됐어요.",
          duration: 1800,
        });
      } catch (error) {
        const message = getUserFacingErrorMessage(error, "오늘은 그만 처리 중 오류가 발생했어요.");
        toast.show({ type: "error", title: "처리 실패", message, duration: 2200 });
      }
      return;
    }

    if (result === "unmute_today") {
      if (!dateKey) {
        return;
      }
      try {
        const nextLog = await unmuteTodoReminder({
          dateKey,
          todoId: taskId,
        });
        applyDailyLog(nextLog);
        toast.show({
          type: "positive",
          title: "리마인드 재개",
          message: "이 할일 알림을 다시 받도록 설정했어요.",
          duration: 1800,
        });
      } catch (error) {
        const message = getUserFacingErrorMessage(error, "리마인드 해제 중 오류가 발생했어요.");
        toast.show({ type: "error", title: "처리 실패", message, duration: 2200 });
      }
      return;
    }
  };

  /**
   * 항목 너비의 절반을 넘는 가로선을 그린 뒤 되돌리기 대기 시간이 끝나면 해당 할 일을 삭제한다.
   * 화면에서 제공하는 되돌리기 대기 중에는 호출되지 않으며, 삭제 실패 시 false를 반환해 항목을 복원하게 한다.
   */
  const handleDateTaskGestureDelete = async (taskId: string) => {
    if (!dateKey || !items.some((item) => item.id === taskId)) {
      return false;
    }

    try {
      const nextLog = await deleteTodo({ dateKey, todoId: taskId });
      cancelNativeTodoNotifications({ dateKey, todoId: taskId });
      applyDailyLog(nextLog);
      endNativeFocusLiveActivity({ dateKey, todoId: taskId, revision: nextLog?.revision });
      return true;
    } catch (error) {
      const message = getUserFacingErrorMessage(error, "할일 삭제 중 오류가 발생했어요.");
      toast.show({ type: "error", title: "삭제 실패", message, duration: 2200 });
      return false;
    }
  };

  return {
    handleDateTaskAction,
    toggleDayloTaskDone,
    handleEditTargetFocus,
    handleSaveActualFocus,
    handleSaveTargetFocus,
    handleSaveScheduledStart,
    handleDateAddTasks,
    handleDateTaskMenuAction,
    handleDateTaskGestureDelete,
  };
}
