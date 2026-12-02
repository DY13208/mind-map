const http = require('node:http')
class Docker {
  constructor(socketPath = '/var/run/docker.sock') { this.socketPath = socketPath }
  call(method, path, data, timeout = 70000) {
    return new Promise((resolve, reject) => {
      const body = data === undefined ? undefined : JSON.stringify(data)
      const req = http.request({ socketPath: this.socketPath, path: '/v1.45' + path, method,
        headers: body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : {}, timeout }, res => {
        let raw = ''
        res.setEncoding('utf8'); res.on('data', chunk => { raw += chunk })
        res.on('end', () => {
          let result; try { result = raw ? JSON.parse(raw) : null } catch (_) { return reject(new Error('Invalid Docker response')) }
          if (res.statusCode >= 400) { const err = new Error('Docker operation failed'); err.status = res.statusCode; return reject(err) }
          resolve(result)
        })
      })
      req.on('timeout', () => req.destroy(new Error('Docker timeout'))); req.on('error', reject)
      req.end(body)
    })
  }
  async connect(network, container, aliases = []) {
    try { await this.call('POST', `/networks/${network}/connect`, { Container: container, EndpointConfig: { Aliases: aliases } }) }
    catch (err) {
      if (err.status !== 403) throw err
      const inspected = await this.call('GET', `/containers/${container}/json`)
      if (!inspected.NetworkSettings?.Networks?.[network]) throw err
    }
  }
}
module.exports = { Docker }
