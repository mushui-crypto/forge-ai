// Historical CLI entry; selection and execution live in the shared phase-09 runner.
import { runPhase09Regression } from './lib/phase09-regression.mjs'

process.exitCode = await runPhase09Regression('c02-02')
