import { MAX_BYTES, parseCSV, sample, candidateSample, summarize, compareSessions } from './telemetry.mjs?v=session-compare-1';
const get = id => document.getElementById(id);
let timer;
let current = null;
let baseline = null;
let generation = 0;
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
function renderComparison() {
  const result = compareSessions(baseline?.events ?? [], current?.events ?? []);
  const status = get('comparison-status');
  const description = baseline ? 'Baseline: ' + baseline.source + '.' : 'No baseline saved.';
  const candidate = current ? ' Candidate: ' + current.source + '.' : ' No completed candidate.';
  const note = baseline && current && baseline.kind !== current.kind ? ' Data sources differ; read these changes as descriptive only.' : '';
  status.textContent = description + candidate + note;
  const rows = get('comparison-rows');
  rows.replaceChildren();
  if (!result) return;
  for (const [key, title, unit, factor, precision] of [
    ['count','Detections','',1,0],
    ['confidence','Mean confidence','%',100,1],
    ['p50','p50 latency',' ms',1,1],
    ['p95','p95 latency',' ms',1,1],
  ]) {
    const {before,after,delta}=result[key];
    const change = Number((delta*factor).toFixed(precision));
    const row = document.createElement('tr');
    const heading = textNode('th',title); heading.scope='row';
    row.append(heading,...[(before*factor).toFixed(precision)+unit,(after*factor).toFixed(precision)+unit,
      (change>0?'+':'')+change.toFixed(precision)+(key==='confidence'?' pp':unit)
    ].map(v=>textNode('td',v)));
    rows.append(row);
  }
}
function setCurrent(events, source, kind) {
  current = {events, source, kind};
  get('pin').disabled = false;
  render(events); renderComparison();
}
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
  stop(); let i=0; current=null; get('pin').disabled=true; renderComparison();
  render([]); status('Replaying synthetic sample, at accelerated speed.');
  timer=setInterval(() => {
    render(sample.slice(0,++i));
    if (i===sample.length) { stop(); setCurrent(sample,'synthetic sample','synthetic'); status('Replay complete · synthetic sample.'); }
  },130);
});
get('file').addEventListener('change',async event => {
  const file=event.target.files[0]; event.target.value='';
  if (!file) return;
  const request=stop();
  status('Reading CSV locally…');
  try {
    if (file.size>MAX_BYTES) throw Error('File is larger than 1 MB.');
    const rows=parseCSV(await file.text());
    if (request!==generation) return;
    setCurrent(rows,'imported CSV','imported'); status('Imported '+rows.length+' detections. Nothing uploaded.');
  } catch (error) {
    if (request===generation) status('Import failed: '+error.message+' Previous data kept.');
  }
});
loadSample();
