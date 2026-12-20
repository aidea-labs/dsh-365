/** Rebuild both host and browser entries when source files are edited. */
import { watch } from 'node:fs'
import { spawn } from 'node:child_process'

let child, timer, queued = false
function build() {
  if (child) { queued = true; return }
  child = spawn(process.execPath, ['node_modules/typescript/bin/tsc'], { stdio: 'inherit' })
  child.on('exit', code => {
    if (code === 0) {
      child = spawn(process.execPath, ['scripts/build-client.mjs'], { stdio: 'inherit' })
      child.on('exit', done)
    } else done()
  })
}
function done() {
  child = undefined
  if (queued) { queued = false; build() }
}
const watcher = watch('src', { recursive: true }, () => {
  clearTimeout(timer)
  timer = setTimeout(build, 120)
})
function stop() {
  watcher.close()
  clearTimeout(timer)
  child?.kill()
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
build()
