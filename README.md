# Edge Signal Lab

A browser-only companion dashboard inspired by a team ESP32 keyword-spotting project. This demo was built with AI assistance for Aashish Raj's portfolio. It includes synthetic telemetry, not firmware, audio, a trained model, or a reproduction of the team's results.

Load or replay synthetic detections, or import telemetry from a device/exporter you control. The browser computes mean confidence and nearest-rank p50/p95 latency on the full dataset. The event table shows the latest 12 detections. Confidence scores do not measure accuracy. No imports are uploaded or persisted.

## Start

Serve this directory with `python3 -m http.server 8000` and open `http://localhost:8000`. No build step or runtime dependencies. For GitHub Pages, publish the repository root from the default branch. Run `node --test` for the parser, summary, and mock-DOM entry-point tests (Node.js 20 or newer).

## CSV contract

Plain UTF-8 CSV (commas, no quoted fields), at most 1 MB and 10,000 events. Elapsed time is a nonnegative integer in milliseconds in nondecreasing order. Keywords use letters, digits, underscores or hyphens and begin with a letter. Confidence is in [0,1]. Inference latency is in milliseconds, greater than zero and no more than 60,000.

```csv
elapsed_ms,keyword,confidence,latency_ms
0,start,0.91,14.2
450,stop,0.88,19.3
```

## Compare runs

Choose **Load synthetic comparison** for a deterministic example, or import a
baseline CSV, select **Save current as baseline**, and import the candidate CSV.
The latest completed run appears as the candidate. During replay, partial
results are a preview and comparison/download are disabled. Choosing a CSV
interrupts the replay and restores the previous completed candidate until a
valid new CSV finishes importing. Invalid CSV/UTF-8 leaves that candidate
unchanged. A later selection supersedes an earlier pending read. Browser and
CLI both reject malformed UTF-8 rather than silently replacing bytes. The
baseline lives in this tab only. Changes are candidate minus baseline, using milliseconds for latency
and percentage points for confidence. For a meaningful comparison, capture the
same workload under the same conditions; demo changes are not benchmarks.

Once both runs are present, choose **Download Markdown summary** to save
`edge-signal-comparison.md` locally. It contains aggregate metrics and generic
source labels only: no imported filenames, keywords, timestamps, or raw rows.
The download is generated in the browser; nothing is uploaded.

Set an optional **p95 latency target** (0.1 to 60,000 ms, at most one decimal
place) to check the current completed run and include baseline and candidate
target status in the Markdown summary. The exact p95 value is used for the
check, including equality. Invalid or blank inputs are omitted from the
report, and the target is not saved across reloads. This is a user-defined
latency comparison, not an accuracy measure or a hardware benchmark.

## Reproduce a comparison from the command line

With Node.js 20 or newer, no installation is needed:

```sh
node compare.mjs baseline.csv candidate.csv > comparison.md
node compare.mjs --target 20.0 baseline.csv candidate.csv > comparison.md
```

The CLI uses the same CSV limits and aggregate-only Markdown formatter as the
browser. It labels both inputs as imported CSVs and never includes filenames,
raw rows, or timestamps. The optional target uses the same range and precision
as the browser. An exact match is within target. The target is not an accuracy
measure or independently verified benchmark.

| Exit code | Meaning |
| --- | --- |
| 0 | Report emitted; no target was set or candidate p95 is within target. |
| 1 | Report emitted; candidate p95 exceeds the target. |
| 2 | Invalid arguments, target, or input; no report. A generic diagnostic is written to stderr. |

### Try it without CSV files

The built-in demo uses exactly the synthetic baseline and candidate from
**Load synthetic comparison** in the browser. Both runs are labeled synthetic.
From the project directory:

```sh
node compare.mjs --demo
node compare.mjs --demo --target 20  # exit 0: candidate within target
node compare.mjs --demo --target 16  # exit 1: candidate over target
```

Both target commands still print an aggregate Markdown report. No input files
are needed or read in demo mode; synthetic latency is not a hardware benchmark.

The browser's **Latency by keyword** view compares the union of labels and
shows event counts for both runs. A label needs at least five detections in
each run before p95 and its change appear. This floor reduces comparisons of
very sparse groups. With fewer than 20 detections, nearest-rank p95 is the
maximum; these comparisons are descriptive, not a reliable tail
estimate. The view shows up to 25 labels, largest latency increase first, then
other comparable labels; unpaired or sparse labels follow in label order.
The view stays local and is not included in Markdown exports or CLI output.

## Check workload composition before interpreting a delta

Both the session comparison and the browser/CLI Markdown report now show
**label mix distance**: half the sum of absolute differences between the
observed label proportions in the two completed runs (total variation). Zero
means identical empirical proportions, not necessarily identical counts; 100%
means no observed labels in common. The report also exposes only aggregate
counts of shared and one-sided distinct labels, never label names. Exact zero
and disjointness are distinguished from rounded nearby values.

A changed label mix or event count is a reason to investigate workload
composition before attributing latency changes to an optimization. Equal
counts and mix also do not establish capture comparability, statistical
significance, accuracy, or hardware performance. No threshold or safety gate
is inferred; existing optional p95 target behavior is unchanged.
