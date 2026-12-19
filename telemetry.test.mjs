import {test} from 'node:test';
import assert from 'node:assert/strict';
import {HEADER,parseCSV,summarize,sample} from './telemetry.mjs';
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
