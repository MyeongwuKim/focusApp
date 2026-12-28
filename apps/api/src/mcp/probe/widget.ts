/** 합성 항목만 표시한다. 호스트가 연결되고 첫 결과를 전달한 뒤 직접 누른 버튼에서만 tools/call을 보낸다. */
export const probeHtml = `<!doctype html>
<html lang="ko"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Daylo</title>
<style>
  * { box-sizing: border-box }
  body { margin: 0; padding: 16px; font: 16px/1.5 system-ui,sans-serif; color: #23232b; background: white }
  h1 { margin: 0; font-size: 18px }
  p { color: #686671; font-size: 14px; margin: 6px 0 12px }
  label { display: flex; align-items: center; gap: 10px; min-height: 46px; border-top: 1px solid #e2e0e6 }
  input { accent-color: #6352e8; width: 20px; height: 20px }
  footer { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px }
  button { border: none; border-radius: 12px; flex: 1 1 auto; font: inherit; font-weight: 600;
    min-height: 46px; padding: 8px; background: #eae6fc; color: #5543cf }
  #go { background: #6352e8; color: white }
  #go:disabled { background: #e2e0e6; color: #686671 }
</style></head>
<body>
<h1>Daylo</h1>
<p id="status" role="status"></p>
<section hidden>
  <label><input type="checkbox" value="walk" checked><span></span></label>
  <label><input type="checkbox" value="read" checked><span></span></label>
  <footer><button id="cancel"></button><button id="go"></button></footer>
</section>
<script>
  const ko = (navigator.language || 'ko').startsWith('ko');
  document.documentElement.lang = ko ? 'ko' : 'en';
  const statusLine = document.querySelector('#status');
  const panel = document.querySelector('section');
  const go = document.querySelector('#go');
  const cancel = document.querySelector('#cancel');
  const boxes = [...document.querySelectorAll('input')];
  const titles = ko ? ['산책하기', '책 읽기'] : ['Take a walk', 'Read a book'];
  boxes.forEach((box, i) => box.nextElementSibling.textContent = titles[i]);
  const intro = ko ? '카드 테스트 · 실제 할 일은 저장되지 않아요.' : 'Card test · No tasks will be saved.';
  statusLine.textContent = intro;
  cancel.textContent = ko ? '취소' : 'Cancel';
  go.textContent = ko ? '선택 확인' : 'Review';
  let step = 'init';
  let challenge;
  let origin = '*';
  let requestId = 0;
  let timer;
  function send(message) {
    parent.postMessage({jsonrpc: '2.0', ...message}, origin);
  }
  function finish(text) {
    clearTimeout(timer);
    challenge = undefined;
    step = 'done';
    panel.hidden = true;
    statusLine.textContent = text;
  }
  function fail() {
    finish(ko ? '테스트를 완료하지 못했어요. 저장된 항목은 없어요.' : 'Test incomplete. Nothing saved.');
  }
  function request(method, params) {
    clearTimeout(timer);
    timer = setTimeout(fail, 45000);
    send({id: ++requestId, method, params});
  }
  const selected = () => boxes.filter(box => box.checked).map(box => box.value);
  panel.onchange = () => { go.disabled = selected().length === 0; };
  cancel.onclick = () => finish(ko ? '테스트를 취소했어요.' : 'Test cancelled.');
  go.onclick = event => {
    if (!event.isTrusted || !['choose', 'reviewed'].includes(step)) return;
    const ids = selected();
    if (!ids.length || Date.now() >= challenge.expiresAt) return fail();
    step = step === 'choose' ? 'review' : 'confirm';
    go.disabled = true;
    boxes.forEach(box => box.disabled = true);
    request('tools/call', {name: 'daylo_probe_' + step, arguments: {...challenge, ids}});
  };
  addEventListener('message', event => {
    const msg = event.data;
    if (event.source !== parent || event.source === window || msg?.jsonrpc !== '2.0' ||
        (origin !== '*' && event.origin !== origin) || step === 'done') return;
    if (step === 'ready' && msg.method === 'ui/notifications/tool-result') {
      const meta = msg.params?._meta;
      if (!meta?.proof || !meta.id || !meta.expiresAt || msg.params.isError) return fail();
      challenge = {id: meta.id, proof: meta.proof, expiresAt: meta.expiresAt};
      clearTimeout(timer);
      step = 'choose';
      panel.hidden = false;
      return;
    }
    if (msg.id !== requestId || msg.method) return;
    if (msg.error || !msg.result || msg.result.isError) return fail();
    if (step === 'init') {
      if (msg.result.protocolVersion !== '2026-01-26') return fail();
      if (event.origin !== 'null') origin = event.origin;
      step = 'ready';
      send({method: 'ui/notifications/initialized', params: {}});
    } else if (step === 'review') {
      const meta = msg.result._meta;
      if (!meta?.proof || meta.id !== challenge.id || meta.expiresAt !== challenge.expiresAt ||
          JSON.stringify(meta.ids) !== JSON.stringify(selected())) return fail();
      clearTimeout(timer);
      challenge.proof = meta.proof;
      step = 'reviewed';
      go.textContent = ko ? '등록 테스트' : 'Test confirmation';
      go.disabled = false;
      go.focus();
    } else if (step === 'confirm') {
      const result = msg.result.structuredContent;
      if (result?.verified !== true || result.saved !== false) return fail();
      finish(ko ? '확인에 성공했어요. 실제로 저장된 항목은 없어요.' : 'Test passed. Nothing saved.');
    }
  });
  request('ui/initialize', {appInfo: {name: 'Daylo probe', version: '1.0.0'},
    appCapabilities: {}, protocolVersion: '2026-01-26'});
</script></body></html>`;
