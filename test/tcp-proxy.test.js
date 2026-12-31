import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';

import { TcpProxy } from '../src/tcp-proxy.js';
import { createLogger } from '../src/logger.js';

const logger = createLogger({ level: 'error' });

function startEchoServer() {
    return new Promise((resolve) => {
        const server = net.createServer((socket) => socket.pipe(socket));
        server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
    });
}

function roundTrip(port, payload) {
    return new Promise((resolve, reject) => {
        const socket = net.createConnection({ host: '127.0.0.1', port }, () => socket.write(payload));
        const chunks = [];
        socket.on('data', (chunk) => {
            chunks.push(chunk);
            if (Buffer.concat(chunks).length >= payload.length) {
                socket.end();
                resolve(Buffer.concat(chunks).toString());
            }
        });
        socket.on('error', reject);
    });
}

async function freePort() {
    const { server, port } = await startEchoServer();
    await new Promise((resolve) => server.close(resolve));
    return port;
}

test('forwards bytes in both directions', async (t) => {
    const upstream = await startEchoServer();
    const listenPort = await freePort();

    const proxy = new TcpProxy({
        listenHost: '127.0.0.1',
        listenPort,
        targetHost: '127.0.0.1',
        targetPort: upstream.port,
        logger,
    });

    await proxy.listen();
    t.after(async () => {
        await proxy.close();
        await new Promise((resolve) => upstream.server.close(resolve));
    });

    assert.equal(await roundTrip(listenPort, 'OPTIONS rtsp://x RTSP/1.0'), 'OPTIONS rtsp://x RTSP/1.0');
});

test('listen() rejects instead of throwing when the port is taken', async (t) => {
    const blocker = await startEchoServer();
    t.after(() => new Promise((resolve) => blocker.server.close(resolve)));

    const proxy = new TcpProxy({
        listenHost: '127.0.0.1',
        listenPort: blocker.port,
        targetHost: '127.0.0.1',
        targetPort: blocker.port,
        logger,
    });

    await assert.rejects(() => proxy.listen(), /EADDRINUSE/);
});

test('a dead upstream does not crash the proxy', async (t) => {
    const deadPort = await freePort();
    const listenPort = await freePort();

    const proxy = new TcpProxy({
        listenHost: '127.0.0.1',
        listenPort,
        targetHost: '127.0.0.1',
        targetPort: deadPort,
        logger,
    });

    await proxy.listen();
    t.after(() => proxy.close());

    await new Promise((resolve) => {
        const socket = net.createConnection({ host: '127.0.0.1', port: listenPort }, () => socket.write('hello'));
        socket.on('close', resolve);
        socket.on('error', resolve);
    });

    // Still serving after the failed connection.
    assert.equal(typeof (await freePort()), 'number');
});

test('close() tears down in-flight connections', async (t) => {
    const upstream = await startEchoServer();
    const listenPort = await freePort();

    const proxy = new TcpProxy({
        listenHost: '127.0.0.1',
        listenPort,
        targetHost: '127.0.0.1',
        targetPort: upstream.port,
        logger,
    });

    await proxy.listen();
    t.after(() => new Promise((resolve) => upstream.server.close(resolve)));

    const socket = net.createConnection({ host: '127.0.0.1', port: listenPort });
    // Being reset by the proxy is the point of this test, not a failure.
    socket.on('error', () => {});
    await new Promise((resolve) => socket.on('connect', resolve));

    const closed = new Promise((resolve) => socket.on('close', resolve));
    await proxy.close();
    await closed;
});

test('enables TCP keepalive and disables Nagle on both legs', async (t) => {
    const upstream = await startEchoServer();
    const listenPort = await freePort();

    const calls = { keepAlive: 0, noDelay: 0 };
    const { setKeepAlive, setNoDelay } = net.Socket.prototype;
    net.Socket.prototype.setKeepAlive = function (enable, delay) {
        if (enable && delay > 0) calls.keepAlive++;
        return setKeepAlive.call(this, enable, delay);
    };
    net.Socket.prototype.setNoDelay = function (noDelay) {
        if (noDelay) calls.noDelay++;
        return setNoDelay.call(this, noDelay);
    };

    const proxy = new TcpProxy({ listenHost: '127.0.0.1', listenPort, targetHost: '127.0.0.1', targetPort: upstream.port, logger });
    await proxy.listen();
    t.after(async () => {
        net.Socket.prototype.setKeepAlive = setKeepAlive;
        net.Socket.prototype.setNoDelay = setNoDelay;
        await proxy.close();
        await new Promise((resolve) => upstream.server.close(resolve));
    });

    await roundTrip(listenPort, 'ping');

    // client leg + upstream leg
    assert.ok(calls.keepAlive >= 2, `setKeepAlive called ${calls.keepAlive}x`);
    assert.ok(calls.noDelay >= 2, `setNoDelay called ${calls.noDelay}x`);
});

// Fetches `size` bytes from a target that closes as soon as it has answered, with a client that
// starts reading only once the target is done (or, when the target is still held open, after a wait).
async function fetchLate(size) {
    let targetClosed;
    const closed = new Promise((resolve) => (targetClosed = resolve));
    const upstream = net.createServer((socket) => {
        socket.on('close', () => targetClosed(true));
        socket.on('error', () => {});
        socket.end(Buffer.alloc(size, 1));
    });
    await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const listenPort = await freePort();

    const proxy = new TcpProxy({
        listenHost: '127.0.0.1',
        listenPort,
        targetHost: '127.0.0.1',
        targetPort: upstream.address().port,
        logger,
    });

    await proxy.listen();
    try {
        return await new Promise((resolve, reject) => {
            let received = 0;
            const socket = net.createConnection({ host: '127.0.0.1', port: listenPort });
            socket.pause();
            const wait = new Promise((done) => setTimeout(() => done(false), 50));
            Promise.race([closed, wait]).then((targetClosedFirst) => {
                socket.on('close', () => resolve({ received, targetClosedFirst }));
                socket.resume();
            });
            socket.on('data', (chunk) => (received += chunk.length));
            socket.on('error', reject);
        });
    } finally {
        await proxy.close();
        await new Promise((resolve) => upstream.close(resolve));
    }
}

test('delivers the whole response when the target closes before the client has read it', async () => {
    // A snapshot: the target answers and closes at once. What the kernel did not take from the proxy
    // in one go is still queued in the proxy then. How much the kernel takes is not known, so find the
    // first size that holds the target open (backpressure) and fetch the sizes just below it.
    const coarse = 256 * 1024;
    let held = coarse;
    for (; held < 16 * 1024 * 1024; held += coarse) {
        const { received, targetClosedFirst } = await fetchLate(held);
        assert.equal(received, held);
        if (!targetClosedFirst) break;
    }
    for (let size = Math.max(held - 2 * coarse, 8 * 1024); size < held; size += 8 * 1024) {
        const { received } = await fetchLate(size);
        assert.equal(received, size);
    }
});
