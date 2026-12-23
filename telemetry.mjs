export const HEADER = 'elapsed_ms,keyword,confidence,latency_ms';
export const MAX_BYTES = 1_000_000;
// Use the same strict decoder and byte bound for browser and CLI input.
export function parseCSVBytes(bytes) {
  if (bytes.byteLength > MAX_BYTES) throw Error('File is larger than 1 MB.');
  let text;
  try { text = new TextDecoder('utf-8', {fatal:true}).decode(bytes); }
  catch { throw Error('CSV must be valid UTF-8.'); }
  return parseCSV(text);
}
export function parseCSV(source) {
  const lines = source.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  if (lines.shift() !== HEADER) throw Error('Header must be ' + HEADER);
  if (!lines.length || lines.length > 10000) throw Error('Expected 1 to 10,000 detections.');
  let prior = -1;
  return lines.map((line, i) => {
    const parts = line.split(',').map(v => v.trim());
    const [time, keyword, score, duration] = parts;
    const [elapsed, confidence, latency] = [time, score, duration].map(Number);
    if (parts.length !== 4 || !/^\d{1,12}$/.test(time) || elapsed < prior ||
      !/^[a-z][a-z0-9_-]{0,31}$/i.test(keyword) ||
      ![score, duration].every(v => /^\d+(\.\d+)?$/.test(v ?? '')) ||
      confidence > 1 || latency <= 0 || latency > 60000) throw Error('Invalid detection on line ' + (i + 2) + '.');
    prior = elapsed;
    return { elapsed, keyword, confidence, latency };
  });
}
export function summarize(events) {
  if (!events.length) return null;
  const latencies = events.map(e => e.latency).sort((a,b) => a-b);
  const percentile = p => latencies[Math.ceil(p * latencies.length) - 1];
  return { count: events.length, confidence: events.reduce((s,e) => s + e.confidence,0) / events.length, p50: percentile(.5), p95: percentile(.95) };
}
export const sample = parseCSV(HEADER + '\n' + Array.from({length:36}, (_,i) => [
  i*450, ['start','stop','left','right','idle'][i%5],
  ((72 + i*17%28)/100).toFixed(2), (13 + i*23%88/10).toFixed(1)
].join(',')).join('\n'));

export const candidateSample = sample.map((event, i) => ({
  ...event,
  confidence: Math.max(0, Math.min(1, event.confidence + (i % 5 === 0 ? -.02 : .01))),
  latency: Math.round(event.latency * 8) / 10,
}));

export function compareSessions(baseline, candidate) {
  const before = summarize(baseline);
  const after = summarize(candidate);
  if (!before || !after) return null;
  return Object.fromEntries(Object.keys(before).map(key => {
    const delta = after[key] - before[key];
    return [key,{ before: before[key], after: after[key], delta, direction: Math.sign(delta) }];
  }));
}

export function comparisonRows(baseline, candidate) {
  const result = compareSessions(baseline, candidate);
  if (!result) return [];
  return [
    ['count','Detections','',1,0],
    ['confidence','Mean confidence','%',100,1],
    ['p50','p50 latency',' ms',1,1],
    ['p95','p95 latency',' ms',1,1],
  ].map(([key,title,unit,factor,precision]) => {
    const {before,after,delta} = result[key];
    const change = Number((delta*factor).toFixed(precision));
    return [title,(before*factor).toFixed(precision)+unit,(after*factor).toFixed(precision)+unit,
      (change>0?'+':'')+change.toFixed(precision)+(key==='confidence'?' pp':unit)];
  });
}

export function comparisonMarkdown(baseline, candidate, target = null) {
  const rows = comparisonRows(baseline?.events ?? [], candidate?.events ?? []);
  if (!rows.length) return null;
  if (target !== null && parseLatencyTarget(String(target)) !== target) target = null;
  if (target !== null) {
    rows.push(['p95 vs target ('+target+' ms)',latencyTargetStatus(baseline.events,target),latencyTargetStatus(candidate.events,target),'n/a']);
  }
  const source = session => session.kind === 'synthetic' ? 'Synthetic sample' : session.kind === 'imported' ? 'Imported CSV' : 'Unspecified data source';
  return [
    '# Edge Signal Lab: session comparison',
    '',
    '- Baseline: '+source(baseline),
    '- Candidate: '+source(candidate),
    ...(baseline.kind !== candidate.kind ? ['- Mixed sources: changes are descriptive only.'] : []),
    '',
    '| Metric | Baseline | Candidate | Change |',
    '| --- | ---: | ---: | ---: |',
    ...rows.map(row => '| '+row.join(' | ')+' |'),
    '',
    workloadMixText(baseline.events, candidate.events),
    '',
    'Change is candidate minus baseline. Confidence deltas are in percentage points (pp).',
    'Confidence is a model score, not a measure of accuracy. Synthetic data are not hardware benchmarks.',
    ''
  ].join('\n');
}

// Deliberately accept 0.1 ms precision only, matching the latency display.
export function parseLatencyTarget(input) {
  const text = input.trim();
  if (!text) return null;
  if (!/^\d{1,5}(\.\d)?$/.test(text)) return NaN;
  const ms = Number(text);
  return ms >= 0.1 && ms <= 60000 ? ms : NaN;
}

export function latencyTargetStatus(events, target) {
  const summary = summarize(events);
  if (!summary) return 'No completed run';
  return summary.p95 <= target ? 'Within target' : 'Over target';
}

export const KEYWORD_MIN_EVENTS = 5;
export const KEYWORD_DISPLAY_LIMIT = 25;

export function compareKeywords(baseline, candidate) {
  const byLabel = new Map();
  for (const [side, events] of [baseline,candidate].entries()) {
    for (const event of events) {
      if (!byLabel.has(event.keyword)) byLabel.set(event.keyword,[[],[]]);
      byLabel.get(event.keyword)[side].push(event);
    }
  }
  return [...byLabel].map(([keyword,[before,after]]) => {
    const comparable = Math.min(before.length,after.length) >= KEYWORD_MIN_EVENTS;
    const baselineP95 = comparable ? summarize(before).p95 : null;
    const candidateP95 = comparable ? summarize(after).p95 : null;
    return {keyword, baselineCount:before.length, candidateCount:after.length,
      baselineP95, candidateP95, delta:comparable ? candidateP95-baselineP95 : null};
  }).sort((a,b) => (b.delta ?? -Infinity) - (a.delta ?? -Infinity) ||
    (a.keyword < b.keyword ? -1 : a.keyword > b.keyword ? 1 : 0));
}

// Empirical label distribution distance, expressed as total variation.
// Use integer counts (bounded by the CSV contract) to preserve exact zero.
export function compareWorkloadMix(baseline, candidate) {
  if (!baseline.length || !candidate.length) return null;
  const counts = new Map();
  for (const [side, events] of [baseline,candidate].entries()) {
    for (const {keyword} of events) {
      if (!counts.has(keyword)) counts.set(keyword,[0,0]);
      counts.get(keyword)[side]++;
    }
  }
  let shared = 0, baselineOnly = 0, candidateOnly = 0, numerator = 0;
  for (const [before,after] of counts.values()) {
    if (before && after) shared++;
    else if (before) baselineOnly++;
    else candidateOnly++;
    numerator += Math.abs(before*candidate.length - after*baseline.length);
  }
  const distance = numerator/(2*baseline.length*candidate.length);
  return {shared,baselineOnly,candidateOnly,distance,
    sameCount:baseline.length===candidate.length};
}

export function workloadMixText(baseline, candidate) {
  const mix = compareWorkloadMix(baseline,candidate);
  if (!mix) return 'Pair two completed runs to compare their label mix.';
  const percent = mix.distance*100;
  const display = percent > 0 && percent.toFixed(2)==='0.00' ? '<0.01%'
    : percent < 100 && percent.toFixed(2)==='100.00' ? '>99.99%'
      : percent.toFixed(2)+'%';
  const note = mix.distance!==0 || !mix.sameCount
    ? ' Runs differ in label mix or count; aggregate latency changes may reflect workload differences.'
    : ' Equal observed counts and mix do not establish equivalent capture conditions.';
  return 'Label mix distance: '+display+' (0% = identical observed proportions; 100% = no shared labels). '+
    mix.shared+' shared, '+mix.baselineOnly+' baseline-only, '+mix.candidateOnly+' candidate-only distinct labels.'+note;
}
