// Read a group from one immutable generated directory. Holding its descriptor
// prevents inode reuse even if several exchanges complete during the reads.
import fs from 'node:fs'
import path from 'node:path'

export function readGenerated(files, encoding = null) {
  const root = path.resolve('.rules-dev')
  for (let attempt = 0; attempt < 16; attempt++) {
    let fd, result, failure
    try {
      fd = fs.openSync(root, 'r')
      const before = fs.fstatSync(fd, { bigint: true })
      try {
        result = files.map((file) => {
          if (file.split('/').some((part) => !part || part === '.' || part === '..'))
            throw Error('Invalid generated path: ' + file)
          return fs.readFileSync(path.join(root, file), encoding)
        })
      } catch (error) {
        // A removed member can fail mid-read. Retry only across an exchange.
        failure = error
      }
      const after = fs.statSync(root, { bigint: true })
      if (before.dev !== after.dev || before.ino !== after.ino) continue
    } catch (error) {
      // On macOS an open of the directory can race removal of the
      // exchanged directory. A stable missing member is a real error.
      if (error.code !== 'ENOENT' || attempt === 15) throw error
      continue
    } finally {
      if (fd !== undefined) fs.closeSync(fd)
    }
    if (failure) throw failure
    return result
  }
  throw Error('Generated files changed during 16 consecutive reads')
}
