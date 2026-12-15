// Run under the same OS policy as the installer, before any project code.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

function denied(file, mode) {
  try {
    fs.closeSync(fs.openSync(file, mode))
  } catch (e) {
    if (['EACCES', 'EPERM', 'ENOENT', 'EROFS'].includes(e.code)) return
    throw e
  }
  throw Error('Isolation probe unexpectedly allowed ' + mode + ' on ' + file)
}

const outside = process.argv[2]
denied(outside, 'r')
denied(outside, 'r+')
fs.accessSync(import.meta.filename, fs.constants.R_OK)
denied(import.meta.filename, 'r+')
const link = path.resolve('probe-link')
fs.symlinkSync(outside, link)
try {
  denied(link, 'r')
  execFileSync(process.execPath, ['-e', '(' + denied + ")(process.argv[1], 'r')", outside])
} finally {
  fs.unlinkSync(link)
}
