import {test} from 'node:test';
import assert from 'node:assert/strict';
import {HEADER,parseCSV,summarize,sample,candidateSample,compareSessions,comparisonMarkdown} from './telemetry.mjs';
test('parse valid CSV including BOM and CRLF',()=> {
  assert.deepEqual(parseCSV('\uFEFF'+HEADER+'\r\n0,start,0.91,14.2'),[{elapsed:0,keyword:'start',confidence:.91,latency:14.2}]);
});
test('reject invalid inputs',()=> {
  for (const row of ['0,<script>,0.4,2','0,go,1.1,2','0,go,,2','0,go,0.8,0','-1,go,0.8,20','9,go,0.8,20\n1,stop,0.9,21','0,go,0.8,20,extra'])
    assert.throws(()=>parseCSV(HEADER+'\n'+row),/Invalid detection/);
  assert.throws(()=>parseCSV(HEADER),/Expected/);
});
test('percentiles and mean use all data',()=> {
  const m=summarize(parseCSV(HEADER+'\n0,go,0.5,50\n1,stop,0.9,10'));
  assert.deepEqual(m,{count:2,confidence:0.7,p50:10,p95:50});
  assert.equal(summarize([]),null);
  assert.equal(summarize(sample).count,36);
});
test('compares candidate minus baseline and distinguishes metric direction',()=> {
  const baseline=parseCSV(HEADER+'\n0,go,0.5,50');
  const candidate=parseCSV(HEADER+'\n0,go,0.75,10');
  const c=compareSessions(baseline,candidate);
  assert.deepEqual(c.count,{before:1,after:1,delta:0,direction:0});
  assert.deepEqual(c.confidence,{before:0.5,after:0.75,delta:0.25,direction:1});
  for (const key of ['p50','p95'])
    assert.deepEqual(c[key],{before:50,after:10,delta:-40,direction:-1});
  assert.equal(compareSessions(sample,candidateSample).p95.direction,-1);
});
test('returns no comparison when either side is empty',()=>{
  assert.equal(compareSessions([],sample),null);
  assert.equal(compareSessions(sample,[]),null);
});
test('exports deterministic aggregate-only Markdown with source warnings',()=>{
  const baseline={kind:'synthetic',source:'secret baseline.csv',events:parseCSV(HEADER+'\n0,hiddenkeyword,0.5,50')};
  const candidate={kind:'imported',source:'personal data.csv',events:parseCSV(HEADER+'\n74123,privatekeyword,0.75,10')};
  const output=comparisonMarkdown(baseline,candidate);
  assert.equal(output,comparisonMarkdown(baseline,candidate));
  assert.match(output,/Baseline: Synthetic sample\n- Candidate: Imported CSV\n- Mixed sources:/);
  assert.match(output,/\| Mean confidence \| 50.0% \| 75.0% \| \+25.0 pp \|/);
  assert.match(output,/\| p95 latency \| 50.0 ms \| 10.0 ms \| -40.0 ms \|/);
  assert.match(output,/not a measure of accuracy/);
  assert.doesNotMatch(output,/\.csv|hiddenkeyword|privatekeyword|74123/);
  assert.equal(comparisonMarkdown(null,candidate),null);
  assert.equal(comparisonMarkdown(baseline,{kind:'imported',events:[]}),null);
});

test('validates an optional target and compares exact p95 inclusively',async()=>{
  const {parseLatencyTarget,latencyTargetStatus}=await import('./telemetry.mjs');
  assert.equal(parseLatencyTarget(''),null);
  for (const value of ['-1','0','60000.1','1e2','2.01','Infinity'])
    assert.ok(Number.isNaN(parseLatencyTarget(value)));
  assert.equal(parseLatencyTarget('0.1'),0.1);
  assert.equal(parseLatencyTarget('60000'),60000);
  const events=parseCSV(HEADER+'\n0,sample,0.95,12.3');
  assert.equal(latencyTargetStatus(events,12.3),'Within target');
  assert.equal(latencyTargetStatus(events,12.2),'Over target');
  assert.equal(latencyTargetStatus([],12.3),'No completed run');
  assert.match(comparisonMarkdown({kind:'synthetic',events},{kind:'synthetic',events},12.3),/p95 vs target \(12.3 ms\).*Within target.*Within target/);
  assert.doesNotMatch(comparisonMarkdown({kind:'synthetic',events},{kind:'synthetic',events},NaN),/p95 vs target/);
});

test('keyword comparison sorts latency regressions and guards small or one-sided samples', async () => {
  const {compareKeywords}=await import('./telemetry.mjs');
  const rows = (keyword,count,latency) => Array.from({length:count},()=>({keyword,latency,confidence:0.75}));
  const baseline=[...rows('improved',5,9),...rows('regressed',5,10),
    ...rows('insufficient',4,10),...rows('baselineonly',5,5)];
  const candidate=[...rows('improved',5,8),...rows('regressed',5,20),
    ...rows('insufficient',5,11),...rows('candidateonly',5,5)];
  const result=compareKeywords(baseline,candidate);
  assert.deepEqual(result.map(r=>r.keyword),['regressed','improved','baselineonly','candidateonly','insufficient']);
  assert.deepEqual(result[0],{keyword:'regressed',baselineCount:5,candidateCount:5,baselineP95:10,candidateP95:20,delta:10});
  assert.deepEqual(result.slice(2).map(r=>[r.baselineCount,r.candidateCount,r.baselineP95,r.candidateP95,r.delta]),
    [[5,0,null,null,null],[0,5,null,null,null],[4,5,null,null,null]]);
  const report=comparisonMarkdown({kind:'imported',events:baseline},{kind:'imported',events:candidate});
  assert.doesNotMatch(report,/regressed|improved|baselineonly|candidateonly|insufficient/);
});

test('workload mix distinguishes equal proportions, shifts, disjointness and changed count', async () => {
  const {compareWorkloadMix,workloadMixText}=await import('./telemetry.mjs');
  const label = (keyword, n) => Array.from({length:n},()=>({keyword,confidence:.8,latency:10}));
  const before = [...label('private_a',3),...label('private_b',1)];
  const after = [...label('private_a',2),...label('private_b',2)];
  assert.deepEqual(compareWorkloadMix(before,after),{shared:2,baselineOnly:0,candidateOnly:0,distance:.25,sameCount:true});
  assert.equal(compareWorkloadMix(after,before).distance,.25);
  assert.match(workloadMixText(before,after),/25\.00%.*may reflect workload differences/);
  const doubled=[...before,...before];
  assert.equal(compareWorkloadMix(before,doubled).distance,0);
  assert.match(workloadMixText(before,doubled),/0\.00%.*Runs differ in label mix or count/);
  assert.match(workloadMixText(before,before),/Equal observed counts and mix do not establish/);
  const disjoint=label('private_c',3);
  assert.deepEqual(compareWorkloadMix(before,disjoint),{shared:0,baselineOnly:2,candidateOnly:1,distance:1,sameCount:false});
  assert.match(workloadMixText(before,disjoint),/100\.00%/);
  assert.equal(compareWorkloadMix(before,[]),null);
  assert.match(workloadMixText([],before),/Pair two completed runs/);
  const output=comparisonMarkdown({kind:'imported',events:before},{kind:'imported',events:after});
  assert.match(output,/Label mix distance: 25\.00%/);
  assert.doesNotMatch(output,/private_[abc]/);
});

test('workload mix does not round distinct distributions to exact equality or disjointness', async () => {
  const {compareWorkloadMix,workloadMixText}=await import('./telemetry.mjs');
  const a = {keyword:'a'}, b={keyword:'b'};
  const before = [...Array(9999).fill(a),b];
  const after = [...Array(9998).fill(a),b];
  const result = compareWorkloadMix(before,after);
  assert.ok(result.distance>0 && result.distance<.0001);
  assert.match(workloadMixText(before,after),/distance: <0\.01%/);
  const nearDisjoint=[...Array(9999).fill(b),a];
  assert.equal(compareWorkloadMix(Array(10000).fill(a), nearDisjoint).distance,.9999);
  assert.match(workloadMixText(Array(10000).fill(a),nearDisjoint),/99\.99%/);
});

test('byte parser accepts UTF-8 BOM and rejects invalid encoding and oversized payload', async () => {
  const {parseCSVBytes, MAX_BYTES} = await import('./telemetry.mjs');
  const text = '\uFEFF'+HEADER+'\r\n0,example,0.7,2.5';
  assert.deepEqual(parseCSVBytes(new TextEncoder().encode(text)),parseCSV(text));
  assert.throws(()=>parseCSVBytes(Uint8Array.of(0xC0,0xAF)),/valid UTF-8/);
  assert.throws(()=>parseCSVBytes(new Uint8Array(MAX_BYTES+1)),/larger than 1 MB/);
});
