import { readFileSync } from 'node:fs'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { Bench } from 'tinybench'
import { initializeParsers } from './parsers.js'

const loadMarkdownDataset = () => {
  const jsonPath = fileURLToPath(import.meta.resolve('markdown-dataset'))
  return JSON.parse(readFileSync(jsonPath, 'utf8'))
    .filter(({ markdownEncoding }) => markdownEncoding === 'base64')
    .map(({ markdownEncoded }) => Buffer.from(markdownEncoded, 'base64').toString())
}

const numberFormatter = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 3,
})

const formatNumber = n => numberFormatter.format(n)
const pad = (values, fn, align = 'start') => {
  const max = Math.max(...values.map(v => fn(v).length))
  return v => (align === 'end' ? fn(v).padStart(max) : fn(v).padEnd(max))
}

const BENCHMARK_CONFIG = {
  files: 10,
  rounds: 5,
  timeMs: 1_000,
  warmupMs: 300,
  gcBetweenRounds: false,
}

const shuffle = values => {
  const out = [...values]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

const mean = arr => arr.reduce((sum, x) => sum + x, 0) / arr.length

const stddev = arr => {
  const m = mean(arr)
  const variance = arr.reduce((sum, x) => sum + (x - m) ** 2, 0) / arr.length
  return Math.sqrt(variance)
}

const relativeStdDevPct = arr => {
  const m = mean(arr)
  if (m === 0) return 0
  return (stddev(arr) / m) * 100
}

const printResults = (suiteName, results, outerRounds) => {
  const fmtName = pad(results, r => r.name)
  const fmtOps = pad(results, r => formatNumber(r.avgOpsPerSec), 'end')
  const fmtBest = pad(results, r => formatNumber(r.bestOpsPerSec), 'end')
  const fmtRsd = pad(results, r => `${r.roundRsd.toFixed(2)}%`, 'end')
  const fmtSamplesPerRound = pad(results, r => formatNumber(r.samples / outerRounds), 'end')
  const fmtSamplesTotal = pad(results, r => formatNumber(r.samples), 'end')
  const fastest = results[0]?.avgOpsPerSec ?? 0

  results.forEach(r =>
    console.log(
      `${fmtName(r)}  avg ${fmtOps(r)} ops/sec  best ${fmtBest(r)}  round-RSD ${fmtRsd(r)}  samples/round ${fmtSamplesPerRound(r)}  total ${fmtSamplesTotal(r)}  (${(r.avgOpsPerSec / fastest).toFixed(2)}x)`,
    ),
  )
}

let blackhole = 0

async function runSuite(suiteName, parsers, input, options) {
  console.log(`\n=== ${suiteName} ===`)

  const parserRuns = new Map()
  const parserSamples = new Map()

  const parserEntries = Object.entries(parsers)

  for (let round = 1; round <= options.rounds; round++) {
    const roundParsers = shuffle(parserEntries)
    const bench = new Bench({
      time: options.timeMs,
      warmupTime: options.warmupMs,
    })

    roundParsers.forEach(([name, parse]) =>
      bench.add(name, () => {
        const out = parse(input)
        // Keep a tiny side-effect so benchmarked work is less likely to be optimized away.
        blackhole ^= typeof out === 'string' ? out.length : 1
      }),
    )

    let completed = 0
    bench.addEventListener('cycle', e => {
      completed++
      console.log(
        `Round ${round}/${options.rounds}  ✓ [${completed}/${roundParsers.length}] ${e.task.name}`,
      )
    })

    await bench.run()

    bench.tasks.forEach(({ name, result }) => {
      const runs = parserRuns.get(name) ?? []
      runs.push(result.throughput.mean)
      parserRuns.set(name, runs)

      const samples = parserSamples.get(name) ?? []
      samples.push(result.latency.samples.length)
      parserSamples.set(name, samples)
    })

    if (options.gcBetweenRounds && typeof global.gc === 'function') {
      global.gc()
    }
  }

  const results = [...parserRuns.entries()]
    .map(([name, opsRuns]) => ({
      name,
      avgOpsPerSec: mean(opsRuns),
      bestOpsPerSec: Math.max(...opsRuns),
      roundRsd: relativeStdDevPct(opsRuns),
      samples: (parserSamples.get(name) ?? []).reduce((sum, s) => sum + s, 0),
    }))
    .sort((a, b) => b.avgOpsPerSec - a.avgOpsPerSec)

  console.log(`\n=== ${suiteName} ===`)
  printResults(suiteName, results, options.rounds)
  console.log('')
}

async function main() {
  const options = BENCHMARK_CONFIG

  const allFiles = loadMarkdownDataset()
  const maxFiles = Math.min(options.files, allFiles.length)
  const input = allFiles.slice(0, maxFiles).join('\n\n')
  const inputKb = (input.length / 1024).toFixed(0)

  const host = `${os.platform()} ${os.arch()} | ${os.cpus()[0]?.model ?? 'unknown CPU'}`
  console.log(
    `Input: ${maxFiles}${maxFiles < allFiles.length ? `/${allFiles.length}` : ''} files, ${inputKb} KB`,
  )
  console.log(`Host: ${host}`)
  console.log(`Node: ${process.version}`)
  console.log(
    `Config: rounds=${options.rounds}, time=${options.timeMs}ms, warmup=${options.warmupMs}ms, gcBetweenRounds=${options.gcBetweenRounds}`,
  )

  const suitesByName = await initializeParsers()

  // Validate all parsers to catch errors early
  for (const [suiteName, parsers] of Object.entries(suitesByName)) {
    Object.entries(parsers).forEach(([name, parse]) => {
      const output = parse(input)
      if (output === null || output === undefined) {
        throw new Error(`${suiteName} / ${name} returned ${output}; benchmark aborted`)
      }
    })
  }

  // Run both suites
  for (const [suiteName, parsers] of Object.entries(suitesByName)) {
    await runSuite(suiteName, parsers, input, options)
  }

  // Keep a read of the accumulator so the side-effect remains observable to the runtime.
  if (blackhole === Number.MIN_SAFE_INTEGER) {
    console.log('blackhole guard')
  }
}

main().catch(err => {
  console.error(err.message || err)
  process.exitCode = 1
})
