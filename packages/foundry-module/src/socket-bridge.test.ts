import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SocketBridge } from './socket-bridge.js';

class FakeSocket {
  static all: FakeSocket[] = [];
  static serverUp = false;
  onopen?: () => void;
  onerror?: (error: unknown) => void;
  onclose?: (event: { wasClean: boolean; reason: string }) => void;
  close = vi.fn(() => this.onclose?.({ wasClean: true, reason: '' }));

  constructor() {
    FakeSocket.all.push(this);
    setTimeout(() => {
      if (FakeSocket.serverUp) return this.onopen?.();
      // Browsers report a refused connection as an error followed by a close.
      this.onerror?.('refused');
      this.onclose?.({ wasClean: false, reason: '' });
    });
  }
}

function makeBridge(autoReconnect = true) {
  const onReconnected = vi.fn();
  const config: any = {
    serverHost: 'localhost',
    serverPort: 31415,
    namespace: '/foundry-mcp',
    reconnectAttempts: 5,
    reconnectDelay: 1000,
    connectionTimeout: 10,
    debugLogging: false,
    connectionType: 'websocket',
    autoReconnect,
  };
  return { bridge: new SocketBridge(config, onReconnected), onReconnected };
}

const HOUR = 60 * 60 * 1000;

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
  FakeSocket.serverUp = false;
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('window', { location: { protocol: 'http:' } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function failToConnect(bridge: SocketBridge) {
  const attempt = expect(bridge.connect()).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(1);
  await attempt;
}

describe('SocketBridge reconnection', () => {
  it('connects when the server appears an hour later, and says so once', async () => {
    const { bridge, onReconnected } = makeBridge();
    await failToConnect(bridge);
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(bridge.isRetrying()).toBe(true);
    // About one attempt every 30 seconds.
    expect(FakeSocket.all.length).toBeGreaterThan(100);
    expect(FakeSocket.all.length).toBeLessThan(130);

    FakeSocket.serverUp = true;
    await vi.advanceTimersByTimeAsync(31_000);
    expect(bridge.isConnected()).toBe(true);
    expect(onReconnected).toHaveBeenCalledTimes(1);

    const attempts = FakeSocket.all.length;
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(FakeSocket.all.length).toBe(attempts);
  });

  it('reconnects after the server closes the connection cleanly', async () => {
    FakeSocket.serverUp = true;
    const { bridge, onReconnected } = makeBridge();
    const connected = bridge.connect();
    await vi.advanceTimersByTimeAsync(1);
    await connected;
    expect(onReconnected).not.toHaveBeenCalled();

    FakeSocket.all[0].onclose?.({ wasClean: true, reason: '' });
    expect(bridge.isConnected()).toBe(false);
    await vi.advanceTimersByTimeAsync(1100);
    expect(bridge.isConnected()).toBe(true);
    expect(onReconnected).toHaveBeenCalledTimes(1);
  });

  it('never reconnects once stopped', async () => {
    const { bridge } = makeBridge();
    await failToConnect(bridge);
    bridge.disconnect();
    FakeSocket.serverUp = true;
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(FakeSocket.all).toHaveLength(1);
    expect(bridge.isRetrying()).toBe(false);
  });

  it('stops after five retries when auto-reconnect is off', async () => {
    const { bridge } = makeBridge(false);
    await failToConnect(bridge);
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(FakeSocket.all).toHaveLength(6);
  });
});
