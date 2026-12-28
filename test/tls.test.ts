// How tedious starts TLS, by host name and by IP address, without a server.
import assert from 'node:assert/strict'
import { Duplex } from 'node:stream'
import { mock, test } from 'node:test'
import tls from 'node:tls'

// Before tedious loads: it copies the tls module's functions.
const connect = mock.method(tls, 'connect')
const messageIoModule: unknown = await import('tedious/lib/message-io.js')

type MessageIo = { startTls(details: object, hostname: string, trust: boolean): Promise<void>; securePair?: { cleartext: Duplex } }
const MessageIO = (messageIoModule as { default: new (socket: Duplex, packetSize: number, debug: object) => MessageIo }).default

/** The first bytes tedious sends when it starts TLS: the ClientHello. */
async function clientHello(server: string): Promise<string> {
  const quiet = new Proxy({}, { get: () => () => undefined })
  let io: MessageIo | undefined
  let socket: Duplex | undefined
  try {
    return await new Promise((resolve, reject) => {
      socket = new Duplex({ read() {}, write(chunk: Buffer, _encoding, done) { resolve(chunk.toString('latin1')); done() } })
      io = new MessageIO(socket, 4096, quiet)
      io.startTls({}, server, false).catch(reject)
    })
  } finally {
    io?.securePair?.cleartext.destroy()
    socket?.destroy()
  }
}

test('a host name is sent as the server name, an IP address is not', { timeout: 5000 }, async () => {
  assert.ok((await clientHello('db.example.com')).includes('db.example.com'))
  for (const ip of ['127.0.0.1', '::1']) assert.ok(!(await clientHello(ip)).includes(ip), ip)
})

test('the certificate is checked against the server, an IP address included', { timeout: 5000 }, async () => {
  for (const server of ['db.example.com', '127.0.0.1', '::1', 'fe80::1%lo0']) {
    await clientHello(server)
    const options = connect.mock.calls.at(-1)?.arguments[0] as unknown as tls.ConnectionOptions
    // Node checks the certificate against `servername`, or `host` when that is empty.
    assert.equal(options.servername || options.host, server)
    assert.equal(options.rejectUnauthorized, true)
  }
})
