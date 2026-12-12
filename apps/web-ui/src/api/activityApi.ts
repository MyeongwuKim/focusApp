import {
  ActivityDatesDocument, RecapDatesDocument, CarryTodosDocument, DailyRecapDocument, GenerateDailyRecapDocument,
  TodoCarriesDocument, UndoTodoCarryDocument, type CarryTodosInput,
} from "../graphql/generated";
import { requestGraphql } from "./graphqlClient";

/** 완료·집중 통계에 나타나지 않는 생각이나 이월만 남은 날짜도 포함한다. */
export async function fetchActivityDates(monthKey: string, signal: AbortSignal) {
  return (await requestGraphql(ActivityDatesDocument, { monthKey }, { signal })).activityDates;
}

/** 월 목록에는 회고 본문 없이 생성된 날짜만 요청한다. */
export async function fetchRecapDates(monthKey: string, signal: AbortSignal) {
  return (await requestGraphql(RecapDatesDocument, { monthKey }, { signal })).recapDates;
}

/** 저장된 회고만 읽는다. 기록 변경 여부는 서버의 입력 비교 결과를 사용한다. */
export async function fetchDailyRecap(dateKey: string, signal: AbortSignal) {
  return (await requestGraphql(DailyRecapDocument, { dateKey }, { signal })).dailyRecap ?? null;
}

/** 사용자 요청 시 서버에서 실제 기록을 기반으로 회고를 생성하고 저장한다. */
export async function generateDailyRecap(dateKey: string) {
  return (await requestGraphql(GenerateDailyRecapDocument, { dateKey })).generateDailyRecap;
}

/** 출발일 기준 이월 내역과 현재 실행 취소 가능 여부를 읽는다. */
export async function fetchTodoCarries(dateKey: string, signal: AbortSignal) {
  return (await requestGraphql(TodoCarriesDocument, { dateKey }, { signal })).todoCarries;
}

/** 출발일 revision과 재시도 식별자를 함께 보내 선택한 항목을 이월한다. */
export async function carryTodos(input: CarryTodosInput) {
  return (await requestGraphql(CarryTodosDocument, { input })).carryTodos;
}

/** 서버가 양일의 변경 여부를 확인한 뒤 해당 이월 건만 되돌린다. */
export async function undoTodoCarry(id: string) {
  return (await requestGraphql(UndoTodoCarryDocument, { id })).undoTodoCarry;
}
