import { request } from 'node:http';
import { afterEach, expect, it, vi } from 'vitest';
import { startPilotTransport } from '../src/main/pilot-transport';

const tools = [
  { name: 'read_page', description: 'Read', inputSchema: { type: 'object' } },
];
const action = {
  jsonrpc: '2.0',
  id: 1,
  method: 'tools/call',
  params: { name: 'read_page' },
};
const servers: Awaited<ReturnType<typeof startPilotTransport>>[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.stop();
});

async function setup(
  call: Parameters<typeof startPilotTransport>[1] = async () => 'approved',
) {
  const server = await startPilotTransport(tools, call);
  servers.push(server);
  function post(
    message: unknown,
    headers: Record<string, string> = {},
    method = 'POST',
    path = '',
  ) {
    return new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = request(
        server.url + path,
        {
          method,
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer ' + server.token,
            accept: 'application/json, text/event-stream',
            ...headers,
          },
        },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            body += chunk;
          });
          res.on('end', () => resolve({ status: res.statusCode!, body }));
          res.on('error', reject);
        },
      );
      req.on('error', reject);
      req.end(typeof message === 'string' ? message : JSON.stringify(message));
    });
  }
  return { server, post };
}

it('negotiates MCP and dispatches only listed tools', async () => {
  const call = vi.fn(async () => 'approved');
  const { server, post } = await setup(call);
  expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
  expect(Buffer.from(server.token, 'base64url')).toHaveLength(32);
  const init = await post({
    ...action,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18' },
  });
  expect(JSON.parse(init.body).result.protocolVersion).toBe('2025-06-18');
  expect(
    await post({ jsonrpc: '2.0', method: 'notifications/initialized' }),
  ).toEqual({ status: 202, body: '' });
  expect(
    JSON.parse((await post({ ...action, method: 'tools/list' })).body).result
      .tools,
  ).toEqual(tools);
  expect(
    JSON.parse((await post({ ...action, method: 'ping' })).body).result,
  ).toEqual({});
  expect(
    JSON.parse((await post({ ...action, params: { name: 'eval' } })).body).error
      .code,
  ).toBe(-32602);
  expect(JSON.parse((await post(action)).body).result.content[0].text).toBe(
    'approved',
  );
  expect(call).toHaveBeenCalledTimes(1);
  server.stop();
  await expect(post(action)).rejects.toMatchObject({ code: 'ECONNREFUSED' });
  expect((await setup()).server.token).not.toBe(server.token);
});

it('blocks browser requests, invalid credentials, malformed bodies and unsupported routes before dispatch', async () => {
  const call = vi.fn(async () => 'approved');
  const { post } = await setup(call);
  expect((await post(action, { host: 'attacker.invalid' })).status).toBe(403);
  expect((await post(action, { origin: 'null' })).status).toBe(403);
  expect((await post(action, { 'sec-fetch-site': 'cross-site' })).status).toBe(
    403,
  );
  expect((await post(action, { authorization: '' })).status).toBe(401);
  expect(
    (await post(action, { authorization: 'Bearer ' + 'x'.repeat(43) })).status,
  ).toBe(401);
  expect((await post(action, { 'content-type': 'text/plain' })).status).toBe(
    415,
  );
  expect((await post(action, { 'mcp-protocol-version': 'bogus' })).status).toBe(
    400,
  );
  expect((await post('', {}, 'GET')).status).toBe(405);
  expect((await post(action, {}, 'POST', '?token=foo')).status).toBe(404);
  expect((await post('{')).status).toBe(400);
  expect((await post([action])).status).toBe(400);
  expect((await post({ ...action, id: undefined })).status).toBe(400);
  expect((await post({ ...action, extra: ' '.repeat(16 * 1024) })).status).toBe(
    413,
  );
  expect(
    (await post(' '.repeat(16 * 1024 + 1), { 'transfer-encoding': 'chunked' }))
      .status,
  ).toBe(413);
  expect(call).not.toHaveBeenCalled();
});

it('rejects concurrent prompts, supports cancellation, and discards late results', async () => {
  let markStarted!: (signal: AbortSignal) => void;
  const started = new Promise<AbortSignal>((resolve) => {
    markStarted = resolve;
  });
  let finish!: (result: string) => void;
  const result = new Promise<string>((resolve) => {
    finish = resolve;
  });
  const { post } = await setup(async (_name, _args, signal) => {
    markStarted(signal);
    return result;
  });
  const pending = post(action);
  const signal = await started;
  expect(JSON.parse((await post({ ...action, id: 2 })).body).error.code).toBe(
    -32000,
  );
  await post({
    jsonrpc: '2.0',
    method: 'notifications/cancelled',
    params: { requestId: 1 },
  });
  expect(signal.aborted).toBe(true);
  finish('private');
  const response = await pending;
  expect(response.body).not.toContain('private');
  expect(JSON.parse(response.body).result.isError).toBe(true);
});

it('aborts in-flight work and closes its connection on stop', async () => {
  let markStarted!: (signal: AbortSignal) => void;
  const started = new Promise<AbortSignal>((resolve) => {
    markStarted = resolve;
  });
  const { server, post } = await setup(async (_name, _args, signal) => {
    markStarted(signal);
    return new Promise<string>((resolve) => {
      signal.addEventListener('abort', () => resolve('late result'), {
        once: true,
      });
    });
  });
  const pending = post(action);
  const signal = await started;
  server.stop();
  expect(signal.aborted).toBe(true);
  await expect(pending).rejects.toBeDefined();
});

it('bounds prompt volume and redacts internal errors', async () => {
  const call = vi.fn(async () => {
    throw new Error('private');
  });
  const { post } = await setup(call);
  for (let id = 0; id < 12; id++) {
    const response = await post({ ...action, id });
    expect(response.body).not.toContain('private');
    expect(JSON.parse(response.body).result.isError).toBe(true);
  }
  expect(JSON.parse((await post(action)).body).error.code).toBe(-32000);
  expect(call).toHaveBeenCalledTimes(12);
});
