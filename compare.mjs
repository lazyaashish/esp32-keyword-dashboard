import {constants} from 'node:fs';
import {open} from 'node:fs/promises';
import {MAX_BYTES, comparisonMarkdown, latencyTargetStatus, parseCSV, parseLatencyTarget} from './telemetry.mjs';

const help = 'Usage: node compare.mjs [--target <ms>] BASELINE.csv CANDIDATE.csv';
async function readSession(path) {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (!(await file.stat()).isFile()) throw Error('Not a regular file');
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    let size = 0;
    while (size < buffer.length) {
      const {bytesRead} = await file.read(buffer, size, buffer.length - size, null);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > MAX_BYTES) throw Error('Input too large');
    const csv = new TextDecoder('utf-8', {fatal:true}).decode(buffer.subarray(0,size));
    return {kind:'imported',events:parseCSV(csv)};
  } finally {
    await file.close();
  }
}

async function run(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(help);
    return 0;
  }
  let target = null;
  if (args[0] === '--target') {
    target = parseLatencyTarget(args[1] ?? '');
    if (!Number.isFinite(target)) {
      console.error('Invalid target: expected 0.1 to 60,000 ms with at most one decimal place.');
      return 2;
    }
    args = args.slice(2);
  }
  if (args[0] === '--') args = args.slice(1);
  if (args.length !== 2) {
    console.error(help);
    return 2;
  }
  const sessions = [];
  for (const [index, path] of args.entries()) {
    try {
      sessions.push(await readSession(path));
    } catch {
      const side = index === 0 ? 'Baseline' : 'Candidate';
      console.error(side+' input could not be read as a valid telemetry CSV (maximum 1 MB).');
      return 2;
    }
  }
  process.stdout.write(comparisonMarkdown(sessions[0], sessions[1], target));
  return target !== null && latencyTargetStatus(sessions[1].events,target) === 'Over target' ? 1 : 0;
}
process.exitCode = await run(process.argv.slice(2));
