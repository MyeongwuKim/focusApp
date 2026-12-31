/** 호스트가 전달한 후보를 선택하고 검토한 뒤 직접 확인한 항목만 저장한다. */
export const cardHtml = `<!doctype html>
<html lang="ko"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Daylo</title>
<style>
  :root { color-scheme: light dark; --ink:#23232b; --muted:#686671; --line:#e2e0e6; --bg:white; --accent:#5543cf; --soft:#eae6fc }
  @media (prefers-color-scheme: dark) {
    :root { --ink:#faf9ff; --muted:#c6c4cf; --line:#494853; --bg:#202027; --accent:#ccc6ff; --soft:#393453 }
  }
  * { box-sizing:border-box }
  body { margin:0; padding:16px; background:var(--bg); color:var(--ink); font:16px/1.5 system-ui,sans-serif; overflow-wrap:anywhere }
  h1 { margin:0; font-size:18px }
  p,small { color:var(--muted); font-size:14px; margin:6px 0 }
  label,article { display:flex; align-items:center; gap:12px; min-height:48px; padding:10px 0; border-top:1px solid var(--line) }
  input { flex:none; margin:2px; width:22px; height:22px; accent-color:#6352e8 }
  span,small { display:block; white-space:pre-wrap; min-width:0 }
  footer { display:flex; flex-wrap:wrap; gap:8px; margin-top:12px }
  button { border:none; border-radius:12px; flex:1 1 auto; font:inherit; font-weight:600;
    min-height:46px; padding:8px; background:var(--soft); color:var(--accent) }
  #go { background:#6352e8; color:white }
  #go:disabled { background:var(--line); color:var(--muted) }
  :focus-visible { outline:2px solid var(--accent); outline-offset:2px }
</style></head>
<body>
<h1>Daylo</h1>
<p id="status" role="status" tabindex="-1"></p>
<section hidden>
  <div></div>
  <footer><button id="cancel"></button><button id="go"></button></footer>
</section>
<script>
(() => {
  const ko = (navigator.language || 'ko').startsWith('ko');
  document.documentElement.lang = ko ? 'ko' : 'en';
  const statusLine = document.querySelector('#status');
  const panel = document.querySelector('section');
  const list = document.querySelector('div');
  const go = document.querySelector('#go');
  const cancel = document.querySelector('#cancel');
  cancel.textContent = ko ? '취소' : 'Cancel';
  statusLine.textContent = ko ? '불러오는 중…' : 'Loading…';
  let step = 'init';
  let card, timer, pending, selectionPrompt;
  let origin = '*';
  let requestId = 0;
  function send(message) {
    parent.postMessage({jsonrpc: '2.0', ...message}, origin);
  }
  function finish(text) {
    clearTimeout(timer);
    card = pending = undefined;
    step = 'done';
    panel.hidden = true;
    list.replaceChildren();
    statusLine.textContent = text;
  }
  function fail() {
    finish(ko ? '요청을 확인할 수 없어요. 다시 요청하기 전에 Daylo에서 저장 결과를 확인해 주세요.'
      : 'Could not verify this request. Check Daylo before trying again.');
  }
  function request(method, params) {
    clearTimeout(timer);
    timer = setTimeout(fail, 45000);
    send({id: ++requestId, method, params});
  }
  function row(title, detail, checked) {
    const item = document.createElement(step === 'choose' ? 'label' : 'article');
    if (step === 'choose') {
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = checked;
      item.append(box);
    }
    const titleLine = document.createElement('span');
    const meta = document.createElement('small');
    titleLine.textContent = title;
    meta.textContent = detail;
    titleLine.append(meta);
    item.append(titleLine);
    list.append(item);
  }
  function render(next, reviewing) {
    const remaining = Date.parse(next?.expiresAt) - Date.now();
    if (!next?.id || !next.proof || !(remaining > 0) || typeof next.dryRun !== 'boolean' ||
        !Array.isArray(next.tasks) || (!next.tasks.length && !next.note)) return fail();
    // 검토 결과가 직접 고른 항목과 다르면 새 증명을 사용하지 않는다.
    if (reviewing && (next.id !== card.id || next.proof === card.proof ||
        next.dryRun !== card.dryRun || next.timeZone !== card.timeZone ||
        next.tasks.length !== pending.ids.length || !!next.note !== pending.includeNote ||
        (next.note && (next.note.date !== card.note.date || next.note.text !== card.note.text)) ||
        next.tasks.some((task, i) => {
          const old = card.tasks.find(t => t.id === pending.ids[i]);
          return !old || task.id !== old.id || task.date !== old.date ||
            task.title !== old.title || task.time !== old.time;
        }))) return fail();
    clearTimeout(timer);
    timer = setTimeout(fail, remaining);
    card = next;
    step = reviewing ? 'reviewed' : 'choose';
    const test = card.dryRun ? (ko ? '테스트 · 실제로 저장되지 않아요. ' : 'Test · Nothing will be saved. ') : '';
    const prompt = reviewing ? (ko ? '최종 확인' : 'Final review') : (ko ? '항목을 선택해 주세요' : 'Select items');
    statusLine.textContent = test + prompt + ' · ' + card.timeZone;
    selectionPrompt = statusLine.textContent;
    list.replaceChildren();
    for (const task of card.tasks) {
      const dup = task.duplicate ? (ko ? '중복 가능' : 'Possible duplicate') : '';
      row(task.title, [task.date, task.time, ko ? '1페이지' : 'Page 1', dup].filter(Boolean).join(' · '), true);
    }
    if (card.note) row(card.note.text, 'Thinking Space · ' + card.note.date, !card.tasks.length);
    panel.hidden = false;
    cancel.disabled = false;
    // 선택 버튼의 연속 클릭이 같은 위치의 최종 저장으로 이어지지 않게 한다.
    go.disabled = reviewing;
    if (reviewing) setTimeout(() => { if (step === 'reviewed') go.disabled = false; }, 650);
    go.textContent = !reviewing ? (ko ? '선택 확인' : 'Review selection') :
      card.dryRun ? (ko ? '테스트 확인' : 'Confirm test') : (ko ? 'Daylo에 저장' : 'Save to Daylo');
    if (reviewing) statusLine.focus();
  }
  list.onchange = () => {
    if (step !== 'choose') return;
    const boxes = Array.from(list.querySelectorAll('input'));
    go.disabled = !boxes.slice(0, card.tasks.length || 1).some(box => box.checked);
    if (card.tasks.length && card.note) {
      statusLine.textContent = go.disabled
        ? (ko ? '할 일을 하나 이상 선택해 주세요.' : 'Select at least one task.')
        : selectionPrompt;
    }
  };
  document.addEventListener('keydown', event => {
    if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
  });
  function act(event) {
    if (!event.isTrusted || event.currentTarget.disabled || event.detail > 1 || !['choose', 'reviewed'].includes(step)) return;
    if (Date.now() >= Date.parse(card.expiresAt)) return fail();
    const action = event.currentTarget === cancel ? 'cancel' : step === 'choose' ? 'review' : 'confirm';
    const args = {id: card.id, proof: card.proof};
    if (action === 'review') {
      const boxes = list.querySelectorAll('input');
      const ids = card.tasks.filter((task, i) => boxes[i].checked).map(task => task.id);
      const includeNote = !!card.note && boxes[card.tasks.length].checked;
      if (!ids.length && (card.tasks.length || !includeNote)) return;
      pending = {ids, includeNote};
      Object.assign(args, pending);
      boxes.forEach(box => box.disabled = true);
    }
    step = action;
    go.disabled = cancel.disabled = true;
    request('tools/call', {name: 'daylo_' + action, arguments: args});
  }
  go.onclick = cancel.onclick = act;
  addEventListener('message', event => {
    const msg = event.data;
    if (event.source !== parent || event.source === window || msg?.jsonrpc !== '2.0' ||
        (origin !== '*' && event.origin !== origin) || step === 'done') return;
    if (step === 'ready' && msg.method === 'ui/notifications/tool-result') {
      if (msg.params?.isError) return fail();
      if (msg.params?.structuredContent?.receipt) return finish(ko ? '이미 처리한 요청이에요.' : 'Already processed.');
      return render(msg.params?._meta?.card, false);
    }
    if (msg.id !== requestId || msg.method) return;
    if (msg.error || !msg.result || msg.result.isError) return fail();
    if (step === 'init') {
      if (msg.result.protocolVersion !== '2026-01-26') return fail();
      if (!event.origin.startsWith('https://')) return fail();
      origin = event.origin;
      step = 'ready';
      send({method: 'ui/notifications/initialized', params: {}});
    } else if (step === 'review') {
      render(msg.result._meta?.card, true);
    } else if (step === 'cancel') {
      finish(ko ? '요청을 취소했어요.' : 'Request cancelled.');
    } else if (step === 'confirm') {
      const result = msg.result.structuredContent;
      if (result?.dryRun !== card.dryRun || result.saved !== !card.dryRun) return fail();
      if (card.dryRun) return finish(ko ? '테스트를 완료했어요. 저장된 항목은 없어요.' : 'Test complete. Nothing saved.');
      if (result.taskCount !== card.tasks.length || result.noteSaved !== !!card.note) return fail();
      finish(ko ? '저장했어요. 할 일 ' + result.taskCount + '개 · 메모 ' + Number(result.noteSaved) + '개'
        : 'Saved. Tasks: ' + result.taskCount + ' · Notes: ' + Number(result.noteSaved));
    }
  });
  request('ui/initialize', {appInfo: {name: 'Daylo', version: '1.0.0'},
    appCapabilities: {}, protocolVersion: '2026-01-26'});
})();
</script></body></html>`;
