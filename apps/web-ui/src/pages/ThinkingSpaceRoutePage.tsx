import { ThinkingSheet } from "../features/thinking-space/ThinkingSheet";
import { ThinkingSpace } from "../features/thinking-space/ThinkingSpace";
import { useThoughtScope } from "../queries/thought/queries";

/** 선택한 날짜와 실제 페이지를 원문 초안 및 변환 요청의 대상에 고정한다. */
export function ThinkingSpaceRoutePage({dateKey,pageId,recordId}:{dateKey:string;pageId:string|null;recordId?:string|null}) {
  const scope = useThoughtScope();
  const targetPageId = pageId === "daylo-virtual-page" ? null : pageId;
  if (!scope) return <ThinkingSheet><div className="daylo-state" role="status">로그인한 뒤 생각을 정리해 주세요.</div></ThinkingSheet>;
  return <ThinkingSpace key={JSON.stringify([scope,dateKey,targetPageId,recordId])} scope={scope} dateKey={dateKey} pageId={targetPageId} archiveId={recordId}/>;
}
