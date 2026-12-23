import { MAX_BYTES, parseCSVBytes, sample, candidateSample, summarize, comparisonRows, comparisonMarkdown, parseLatencyTarget, latencyTargetStatus, compareKeywords, workloadMixText, KEYWORD_MIN_EVENTS, KEYWORD_DISPLAY_LIMIT } from './telemetry.mjs?v=transactional-import-1';
const get = id => document.getElementById(id);
let timer;
let current = null;
let lastCompleted = null;
let baseline = null;
let generation = 0;
let target = null;
const textNode = (tag, text) => Object.assign(document.createElement(tag), {textContent:text});
function render(events) {
  const m = summarize(events);
  get('metrics').replaceChildren();
  for (const [label, value] of [
    ['Detections', m ? m.count : '—'],
    ['Mean confidence', m ? (m.confidence*100).toFixed(1)+'%' : '—'],
    ['p50 latency', m ? m.p50.toFixed(1)+' ms' : '—'],
    ['p95 latency', m ? m.p95.toFixed(1)+' ms' : '—']
  ]) {
    const tile = document.createElement('div');
    tile.append(textNode('dt',label),textNode('dd',value));
    get('metrics').append(tile);
  }
  get('rows').replaceChildren(...events.slice(-12).reverse().map(e => {
    const row = document.createElement('tr');
    row.append(...[(e.elapsed/1000).toFixed(2)+' s', e.keyword, (100*e.confidence).toFixed(1)+'%', e.latency.toFixed(1)+' ms'].map(v => textNode('td',v)));
    return row;
  }));
}
function renderTarget() {
  get('latency-target-status').textContent = Number.isNaN(target)
    ? 'Enter a target from 0.1 to 60,000 ms, with at most one decimal place.'
    : target === null
      ? 'No p95 target set.'
      : latencyTargetStatus(current?.events ?? [],target) + ' (' + target + ' ms).';
}
get('latency-target').addEventListener('input', event => {
  target = event.target.validity?.badInput ? NaN : parseLatencyTarget(event.target.value);
  renderTarget();
});
function renderKeywords() {
  const rows = get('keyword-rows');
  const status = get('keyword-status');
  rows.replaceChildren();
  if (!baseline || !current) {
    status.textContent = 'Pair two completed runs to see the keyword breakdown.';
    return;
  }
  const keywords = compareKeywords(baseline.events,current.events);
  status.textContent = 'Showing '+Math.min(keywords.length,KEYWORD_DISPLAY_LIMIT)+' of '+keywords.length+
    ' keywords, largest latency increase first. A dash means fewer than '+KEYWORD_MIN_EVENTS+
    ' detections in at least one run. With fewer than 20 detections, p95 is the maximum; small samples are descriptive only. Keyword rows are not exported.';
  const ms = n => n === null ? '—' : n.toFixed(1)+' ms';
  for (const keyword of keywords.slice(0,KEYWORD_DISPLAY_LIMIT)) {
    const {baselineCount,candidateCount,baselineP95,candidateP95,delta}=keyword;
    const change = delta === null ? null : Number(delta.toFixed(1));
    const row = document.createElement('tr');
    const heading = textNode('th',keyword.keyword); heading.scope='row';
    row.append(heading,...[baselineCount,candidateCount,ms(baselineP95),ms(candidateP95),
      (change>0?'+':'')+ms(change)].map(value => textNode('td',value)));
    rows.append(row);
  }
}
function renderComparison() {
  renderKeywords();
  renderTarget();
  get('workload-status').textContent = workloadMixText(baseline?.events ?? [], current?.events ?? []);
  const result = comparisonRows(baseline?.events ?? [], current?.events ?? []);
  get('download').disabled = !result.length;
  const status = get('comparison-status');
  const description = baseline ? 'Baseline: ' + baseline.source + '.' : 'No baseline saved.';
  const candidate = current ? ' Candidate: ' + current.source + '.' : ' No completed candidate.';
  const note = baseline && current && baseline.kind !== current.kind ? ' Data sources differ; read these changes as descriptive only.' : '';
  status.textContent = description + candidate + note;
  const rows = get('comparison-rows');
  rows.replaceChildren();
  for (const [title,...values] of result) {
    const row = document.createElement('tr');
    const heading = textNode('th',title); heading.scope='row';
    row.append(heading,...values.map(value => textNode('td',value)));
    rows.append(row);
  }
}
function setCurrent(events, source, kind) {
  current = lastCompleted = {events, source, kind};
  get('pin').disabled = false;
  render(events); renderComparison();
}
get('download').addEventListener('click', () => {
  const report = comparisonMarkdown(baseline, current, target);
  if (!report) return;
  const url = URL.createObjectURL(new Blob([report],{type:'text/markdown;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'edge-signal-comparison.md';
  document.body.append(link);
  try { link.click(); }
  finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
});
get('pin').addEventListener('click', () => {
  if (!current) return;
  baseline = current;
  renderComparison();
});
get('clear').addEventListener('click', () => {
  baseline = null; renderComparison();
});
get('example').addEventListener('click', () => {
  stop();
  baseline = { events:sample, source:'synthetic sample', kind:'synthetic' };
  setCurrent(candidateSample,'synthetic candidate','synthetic');
  status('Showing a synthetic comparison. No hardware data.');
});
function stop() { clearInterval(timer); return ++generation; }
function status(text) { get('status').textContent = text; }
function loadSample() {
  stop(); setCurrent(sample,'synthetic sample','synthetic'); status('Synthetic sample · 36 detections · not hardware data.');
}
get('sample').addEventListener('click',loadSample);
get('replay').addEventListener('click',() => {
  const replayGeneration=stop(); let i=0; current=null; get('pin').disabled=true; renderComparison();
  render([]); status('Replaying synthetic sample, at accelerated speed.');
  timer=setInterval(() => {
    if (replayGeneration!==generation) return;
    render(sample.slice(0,++i));
    if (i===sample.length) { stop(); setCurrent(sample,'synthetic sample','synthetic'); status('Replay complete · synthetic sample.'); }
  },130);
});
get('file').addEventListener('change',async event => {
  const file=event.target.files[0]; event.target.value='';
  if (!file) return;
  const request=stop();
  // A replay is a partial preview, not a candidate. Restore the previous
  // completed run when an import interrupts it, before reading any bytes.
  if (!current && lastCompleted) {
    const {events, source, kind} = lastCompleted;
    setCurrent(events,source,kind);
  }
  status('Reading CSV locally…');
  try {
    if (file.size>MAX_BYTES) throw Error('File is larger than 1 MB.');
    const bytes=await file.arrayBuffer();
    if (request!==generation) return;
    const rows=parseCSVBytes(bytes);
    setCurrent(rows,'imported CSV','imported'); status('Imported '+rows.length+' detections. Nothing uploaded.');
  } catch (error) {
    if (request===generation) status('Import failed: '+error.message+' Previous data kept.');
  }
});
loadSample();
