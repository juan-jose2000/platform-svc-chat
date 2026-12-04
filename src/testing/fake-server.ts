import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { TokenSource } from '../common/service-http.js';

// Ayudas para probar los clientes HTTP SIN Docker ni base de datos: un servidor HTTP local que hace de
// «users» o «teachers», y un proveedor de token falso.

export interface FakeReply {
  status?: number;
  body?: string;
  /** No responde nunca (para probar el tiempo de espera). */
  hang?: boolean;
}

export interface FakeRequest {
  method: string | undefined;
  url: string | undefined;
  authorization: string | undefined;
  body: string;
}

export async function startFakeServer() {
  const replies: FakeReply[] = [];
  const requests: FakeRequest[] = [];
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += String(chunk);
    });
    req.on('end', () => {
      requests.push({
        method: req.method,
        url: req.url,
        authorization: req.headers.authorization,
        body,
      });
      const reply = replies.shift() ?? { status: 500, body: '{}' };
      if (reply.hang) return;
      res.writeHead(reply.status ?? 200, {
        'content-type': 'application/json',
      });
      res.end(reply.body ?? '{}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    baseUrl,
    replies,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

export interface FakeTokens extends TokenSource {
  calls: number;
  invalidations: number;
  fails: boolean;
}

export function fakeTokens(): FakeTokens {
  const tokens: FakeTokens = {
    calls: 0,
    invalidations: 0,
    fails: false,
    authorizationHeader: async () => {
      tokens.calls++;
      if (tokens.fails) throw new Error('Keycloak caído');
      return `Bearer T${tokens.calls}`;
    },
    invalidate: () => {
      tokens.invalidations++;
    },
  };
  return tokens;
}
