import { useEffect, useRef, useState } from "react";
import { useAuthStore } from "../../stores/useAuthStore";
import { getNativeAppVersionInfo, getNativeWebViewBridge } from "../../utils/nativeBridge";
import { captureRequest } from "../capture/bridge";
import { ActionPanel } from "../next-action/ActionPanel";
import { loadNotes, monthlyReview, renderMonth, type Logs } from "./month";
import "./planning.css";

/** 인쇄 대상은 별도 문서로 한정한다. 배경 화면과 다른 달의 기록은 포함하지 않는다. */
function saveBrowser(month:string,format:"md"|"pdf",text:string) {
  if (format==="md") {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([text],{type:"text/markdown;charset=utf-8"}));
    link.download = "Daylo-"+month+".md";
    link.click();
    const cleanup = ()=>URL.revokeObjectURL(link.href);
    window.setTimeout(cleanup,30000);
    return cleanup;
  }
  const frame = document.createElement("iframe");
  frame.style.cssText="position:fixed;width:0;height:0;border:0";
  document.body.append(frame);
  const doc = frame.contentDocument!;
  doc.title = "Daylo-"+month;
  doc.body.style.cssText="white-space:pre-wrap;overflow-wrap:anywhere;font:12pt/1.65 sans-serif";
  doc.body.textContent=text;
  const target=frame.contentWindow!;
  target.onafterprint=()=>frame.remove();
  window.setTimeout(()=>frame.remove(),60000);
  target.print();
  return ()=>frame.remove();
}

export function MonthReview({month,rows,logs,dates,close}:{
  month:string;rows:Parameters<typeof monthlyReview>[0];logs:Logs;dates?:string[];close:()=>void;
}) {
  const { days,best,pending,change,halves } = monthlyReview(rows);
  const owner=useAuthStore(state=>state.user?.id);
  const [native,setNative]=useState(false);
  const [notes,setNotes]=useState<Map<string,string[]>|null>(null);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const cleanup=useRef<(()=>void)|null>(null);
  const controller=useRef<AbortController|null>(null);
  const webview=!!getNativeWebViewBridge();
  useEffect(()=>{
    if (webview) void getNativeAppVersionInfo().then(info=>setNative(!!info.capabilities?.includes("record-export-v1")));
    const unsubscribe = useAuthStore.subscribe((next,prev)=>{
      if (next.token!==prev.token || next.user?.id!==prev.user?.id || next.apiOrigin!==prev.apiOrigin) {
        cleanup.current?.();
        controller.current?.abort();
        setNotes(null);
      }
    });
    return ()=>{unsubscribe();controller.current?.abort();cleanup.current?.();};
  },[webview]);
  const through=rows[0].key;
  const included=logs.filter(log=>log.dateKey<=through);
  async function run(format:"notes"|"md"|"pdf"|"copy") {
    if (!owner || controller.current) return;
    const task=new AbortController();
    controller.current=task;
    setError("");
    setBusy(true);
    try {
      if (format==="notes") {
        if (notes) setNotes(null);
        else setNotes(await loadNotes((dates ?? []).filter(d=>d<=through && d.startsWith(month+"-")),task.signal));
        return;
      }
      const text=renderMonth(month,included,notes,format!=="pdf");
      if (!text) return setError("내보낼 기록이 없어요.");
      if (text.length>200000) throw new RangeError();
      if (format==="copy") { await navigator.clipboard.writeText(text); return; }
      if (!webview) {
        cleanup.current?.();
        cleanup.current=saveBrowser(month,format,text);
        return;
      }
      if (!native) return;
      const result=await captureRequest("CAPTURE_EXPORT",owner,{signal:task.signal,file:{month,format,text}});
      if (!result.ok && result.error!=="CANCELLED") setError(result.error==="BUSY"?"열려 있는 공유 창을 닫아 주세요.":"파일을 공유하지 못했어요. 다시 시도해 주세요.");
    } catch(cause) {
      setError(cause instanceof RangeError?"파일이 너무 커요. 원문을 제외해 주세요.":"기록을 준비하지 못했어요. 다시 시도해 주세요.");
    } finally { controller.current=null;setBusy(false); }
  }
  return <ActionPanel title={month.replace("-",".")+" 월간 회고"} close={close} busy={busy}>
    <div className="next-result">
      <h3>{days ? "집중하거나 완료한 날 "+days+"일" : "아직 완료·집중 기록이 없어요"}</h3>
      {best && <p>{best.key.slice(5).replace("-",".")} · {best.seconds ? "가장 긴 집중 "+Math.floor(best.seconds/60)+"분" : "가장 많이 완료한 날"} · 완료 {best.done}개</p>}
      {change!==null && <p>첫 {halves}일과 비교해 최근 {halves}일의 하루 평균 완료 수가 {change===0?"같아요.":Math.abs(change)+"개 "+(change>0?"늘었어요.":"줄었어요.")}</p>}
      {pending>0 && <p>남은 일 {pending}개 중 부담되는 한 가지를 골라 작게 나눠 보세요.</p>}
    </div>
    <div className="pip-entry">기록 내보내기</div>
    <p>{through}까지의 할 일을 포함해요. 개인 기록을 공유할 곳을 확인해 주세요.</p>
    <button className="daylo-text-button" disabled={busy || !dates} aria-pressed={!!notes} onClick={()=>void run("notes")}>
      {notes?"✓ 메모와 생각 원문 포함 중 · 제외하기":"메모와 생각 원문도 포함하기"}</button>
    <div className="next-choices">{webview && !native ?
      <button disabled={busy} onClick={()=>void run("copy")}>Markdown 복사</button> :
      <><button disabled={busy} onClick={()=>void run("md")}>Markdown</button>
      <button disabled={busy} onClick={()=>void run("pdf")}>{native?"PDF":"인쇄 · PDF 저장"}</button></>}</div>
    {busy && <p role="status">기록 준비 중…</p>}
    {error && <p role="alert">{error}</p>}
  </ActionPanel>;
}
