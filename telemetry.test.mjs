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
