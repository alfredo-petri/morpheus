import { fileURLToPath } from "node:url"
import { assertBundleBudget, formatReport, measurePackage } from "./measure.ts"

const root = fileURLToPath(new URL("../..", import.meta.url))
const report = await measurePackage(root)
console.log(formatReport(report))
assertBundleBudget(report)
