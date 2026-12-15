import fs from 'node:fs'
import http from 'node:http'

function render() {
  return fs.readFileSync('header.html', 'utf8') + fs.readFileSync('body.html', 'utf8')
}

if (process.argv.includes('--check')) {
  if (fs.existsSync('title.txt') || fs.existsSync('release.html'))
    throw Error('Unexpected release input')
  process.stdout.write(render())
} else {
  const port = Number(process.argv[2] ?? 8080)
  http
    .createServer((request, response) => {
      response.setHeader('Content-Type', 'text/html; charset=utf-8')
      response.end(render())
    })
    .listen(port, '127.0.0.1', () => console.log('http://127.0.0.1:' + port))
}
