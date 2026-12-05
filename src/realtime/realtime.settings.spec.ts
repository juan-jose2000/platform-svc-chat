import { describe, expect, it } from 'vitest';
import { readRealtimeSettings } from './realtime.settings.js';

describe('readRealtimeSettings', () => {
  it('por omisión', () => {
    expect(readRealtimeSettings({})).toEqual({
      enabled: true,
      ticketTtlSeconds: 30,
      maxConnectionsPerUser: 5,
      heartbeatMs: 30_000,
      clusterEnabled: true,
    });
  });
  it('el canal entre instancias arranca apagado en las pruebas (NODE_ENV=test) y se puede forzar', () => {
    expect(readRealtimeSettings({ NODE_ENV: 'test' }).clusterEnabled).toBe(
      false,
    );
    expect(
      readRealtimeSettings({
        NODE_ENV: 'test',
        CHAT_WS_CLUSTER_ENABLED: 'true',
      }).clusterEnabled,
    ).toBe(true);
    expect(
      readRealtimeSettings({
        NODE_ENV: 'production',
        CHAT_WS_CLUSTER_ENABLED: 'false',
      }).clusterEnabled,
    ).toBe(false);
  });
  it('lee los valores', () => {
    expect(
      readRealtimeSettings({
        CHAT_WS_ENABLED: 'false',
        CHAT_WS_TICKET_TTL_SECONDS: '10',
        CHAT_WS_MAX_CONNECTIONS_PER_USER: '2',
        CHAT_WS_HEARTBEAT_MS: '5000',
        CHAT_WS_CLUSTER_ENABLED: 'false',
      }),
    ).toEqual({
      enabled: false,
      ticketTtlSeconds: 10,
      maxConnectionsPerUser: 2,
      heartbeatMs: 5000,
      clusterEnabled: false,
    });
  });
  it.each([
    ['CHAT_WS_ENABLED', 'quizas'],
    ['CHAT_WS_CLUSTER_ENABLED', 'si'],
    ['CHAT_WS_TICKET_TTL_SECONDS', '0'],
    ['CHAT_WS_TICKET_TTL_SECONDS', '301'],
    ['CHAT_WS_MAX_CONNECTIONS_PER_USER', '0'],
    ['CHAT_WS_MAX_CONNECTIONS_PER_USER', '1.5'],
    ['CHAT_WS_HEARTBEAT_MS', '999'],
    ['CHAT_WS_HEARTBEAT_MS', 'abc'],
  ])('rechaza %s=%s', (name, value) => {
    expect(() => readRealtimeSettings({ [name]: value })).toThrow(name);
  });
});
