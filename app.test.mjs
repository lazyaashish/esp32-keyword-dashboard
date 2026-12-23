import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';

test('HTML entry point keeps comparison and download usable after an invalid import', async t => {
  const html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
  let download;
  let activeTick;
  const csvFile = text => ({size:new TextEncoder().encode(text).length,arrayBuffer:async()=>new TextEncoder().encode(text).buffer,text:async()=>text});
  let blob;
  let clickedAfterAppend = false;
  function element() {
    return {
      children: [],
      handlers: {},
      append(...nodes) { this.children.push(...nodes); },
      replaceChildren(...nodes) { this.children = nodes; },
      addEventListener(name, handler) { this.handlers[name] = handler; },
      remove() { this.removed = true; },
      click() {
        clickedAfterAppend = document.body.children.includes(this);
        download = this.download;
      },
    };
  }
  const ids = new Map([...html.matchAll(/id="([^"]+)"/g)].map(([,id]) => [id, element()]));
  const get = id => ids.get(id);
  const click = id => get(id).handlers.click();
  t.mock.method(URL, 'createObjectURL', value => { blob = value; return 'blob:synthetic-test'; });
  t.mock.method(URL, 'revokeObjectURL', () => {});
  t.mock.method(globalThis, 'setTimeout', callback => { callback(); return 0; });
  t.mock.method(globalThis, 'setInterval', callback => { activeTick = callback; return 1; });
  t.mock.method(globalThis, 'clearInterval', () => { activeTick = undefined; });
  globalThis.document = {getElementById: get, createElement: element, body: element()};
  t.after(() => { delete globalThis.document; });
  const entry = html.match(/<script type="module" src="([^"]+)"/)?.[1];
  assert.ok(entry, 'HTML references an entry module');
  await import(new URL(entry, import.meta.url));

  assert.equal(get('download').disabled, true);
  click('download');
  assert.equal(download, undefined);
  assert.equal(get('keyword-rows').children.length, 0);
  assert.match(get('workload-status').textContent,/Pair two completed runs/);
  click('example');
  assert.equal(get('keyword-rows').children.length, 5);
  assert.match(get('workload-status').textContent,/distance: 0\.00%.*5 shared/);
  assert.match(get('keyword-status').textContent, /fewer than 5 detections/);
  assert.equal(get('download').disabled, false);
  assert.equal(get('comparison-rows').children.length, 4);
  const comparisonStatus = get('comparison-status').textContent;
  const renderedSummary = get('comparison-rows').children;

  const target = {
    value: 'synthetic-test.csv',
    files: [csvFile('bad,header\n1,2')],
  };
  await get('file').handlers.change({target});
  assert.equal(target.value, '');
  assert.match(get('status').textContent, /Import failed:.*Previous data kept/);
  assert.equal(get('comparison-status').textContent, comparisonStatus);
  assert.equal(get('comparison-rows').children, renderedSummary);
  assert.equal(get('download').disabled, false);

  // Interrupt an in-progress replay with a failed import; never compare partial replay data.
  click('replay'); activeTick();
  assert.equal(get('download').disabled,true);
  assert.equal(get('pin').disabled,true);
  await get('file').handlers.change({target:{value:'bad.csv',files:[csvFile('bad,header')] }});
  assert.equal(activeTick,undefined);
  assert.match(get('status').textContent,/Import failed:.*Previous data kept/);
  assert.equal(get('comparison-status').textContent,comparisonStatus);
  assert.equal(get('download').disabled,false);
  assert.equal(get('pin').disabled,false);

  // A late read must not replace a newer synthetic selection.
  let finishRead;
  const late = get('file').handlers.change({target:{value:'late.csv',files:[{size:35,
    arrayBuffer:()=>new Promise(resolve=>{finishRead=resolve;}),
    text:()=>new Promise(resolve=>{finishRead=resolve;})}]}});
  click('example');
  const afterNewer = get('status').textContent;
  finishRead(new TextEncoder().encode('elapsed_ms,keyword,confidence,latency_ms\n0,start,0.7,1').buffer);
  await late;
  assert.equal(get('status').textContent,afterNewer);
  assert.equal(get('comparison-status').textContent,comparisonStatus);

  const invalidUtf8 = Uint8Array.from([0xEF,0xBB,0xBF,0xC0,0xAF]);
  await get('file').handlers.change({target:{value:'bad-utf8.csv',files:[{size:invalidUtf8.length,
    arrayBuffer:async()=>invalidUtf8.buffer,text:async()=>new TextDecoder().decode(invalidUtf8)}]}});
  assert.match(get('status').textContent,/valid UTF-8/);
  assert.equal(get('comparison-status').textContent,comparisonStatus);
  assert.equal(get('download').disabled,false);

  click('download');
  assert.equal(download, 'edge-signal-comparison.md');
  assert.equal(clickedAfterAppend, true);
  assert.equal(blob.type, 'text/markdown;charset=utf-8');
  const report = await blob.text();
  assert.match(report, /Baseline: Synthetic sample\n- Candidate: Synthetic sample/);
  assert.match(report, /p95 latency/);
  assert.match(report, /Label mix distance: 0\.00%/);
  assert.doesNotMatch(report, /synthetic-test\.csv|bad,header/);

  const setTarget = value => get('latency-target').handlers.input({target:{value}});
  assert.equal(get('latency-target-status').textContent, 'No p95 target set.');
  setTarget('0.1');
  assert.match(get('latency-target-status').textContent, /Over target/);
  click('download');
  assert.match(await blob.text(), /0.1 ms.*Over target.*Over target/);
  setTarget('60000');
  assert.match(get('latency-target-status').textContent, /Within target/);
  setTarget('60000.1');
  assert.match(get('latency-target-status').textContent, /Enter a target/);
  click('download');
  assert.doesNotMatch(await blob.text(), /p95 vs target/);
  setTarget('');
  assert.equal(get('latency-target-status').textContent, 'No p95 target set.');
  const manyCsv = 'elapsed_ms,keyword,confidence,latency_ms\n' + Array.from({length:30},(_,i)=>i+',extra'+i+',0.5,12').join('\n');
  await get('file').handlers.change({target:{value:'sample.csv',files:[csvFile(manyCsv)]}});
  assert.equal(get('keyword-rows').children.length, 25);
  assert.match(get('keyword-status').textContent,/25 of 35 keywords/);
  assert.match(get('workload-status').textContent,/100\.00%.*0 shared, 5 baseline-only, 30 candidate-only/);
  click('download');
  assert.doesNotMatch(await blob.text(), /extra[0-9]/);
  click('clear');
  assert.equal(get('keyword-rows').children.length,0);
  assert.match(get('workload-status').textContent,/Pair two completed runs/);
  assert.equal(get('download').disabled, true);
  assert.equal(get('comparison-rows').children.length, 0);
});
