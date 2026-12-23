import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { IncomingMessage, RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { createTransport } from '../../../src/moodle/client.ts';
import { Secret } from '../../../src/moodle/secret.ts';
import { loadSiteInfo } from '../../../src/moodle/site.ts';
import type { MoodleErrorKind, MoodleTransport } from '../../../src/moodle/types.ts';

const TOKEN = 'not-a-real-token';

/** A transport connected to a local server that plays Moodle, installed under /lms. */
async function connect(
  t: TestContext,
  moodle: RequestListener,
  limits: { timeoutMs?: number; maxConcurrency?: number } = {},
): Promise<{ transport: MoodleTransport; url: string }> {
  const server = createServer(moodle);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  const url = `http://127.0.0.1:${port}/lms`;
  const transport = createTransport({
    url,
    token: new Secret(TOKEN),
    timeoutMs: 5_000,
    maxConcurrency: 4,
    ...limits,
  });
  return { transport, url };
}

const answer =
  (body: string, headers: Record<string, string> = {}, status = 200): RequestListener =>
  (request, response) => {
    request.resume();
    response.writeHead(status, headers).end(body);
  };

async function readForm(request: IncomingMessage): Promise<URLSearchParams> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return new URLSearchParams(Buffer.concat(chunks).toString());
}

const failsWith = (kind: MoodleErrorKind, outcomeUnknown = false) => ({
  name: 'MoodleError',
  kind,
  outcomeUnknown,
});

test('sends the token in the body, never in the URL', async (t) => {
  let url: string | undefined;
  let form = new URLSearchParams();
  const { transport } = await connect(t, async (request, response) => {
    url = request.url;
    form = await readForm(request);
    response.end('null');
  });
  assert.equal(await transport.call('core_x', { id: 4 }), null);
  assert.equal(url, '/lms/webservice/rest/server.php');
  assert.equal(form.get('wstoken'), TOKEN);
  assert.equal(form.get('wsfunction'), 'core_x');
  assert.equal(form.get('id'), '4');
});

test('display text is filtered with browser links; edit text is untouched', async (t) => {
  const forms: URLSearchParams[] = [];
  const { transport, url } = await connect(t, async (request, response) => {
    forms.push(await readForm(request));
    const link = `http://${request.headers.host}/lms/webservice/pluginfile.php/5/a/b.png`;
    response.end(JSON.stringify({ intro: `<img src="${link}">` }));
  });
  const settings = (form: URLSearchParams | undefined) =>
    ['raw', 'filter', 'fileurl'].map((name) => form?.get(`moodlewssetting${name}`));

  assert.deepEqual(await transport.call('f', {}), {
    intro: `<img src="${url}/pluginfile.php/5/a/b.png">`,
  });
  assert.deepEqual(settings(forms[0]), ['0', '1', '1']);

  assert.deepEqual(await transport.call('f', {}, { text: 'edit' }), {
    intro: `<img src="${url}/webservice/pluginfile.php/5/a/b.png">`,
  });
  assert.deepEqual(settings(forms[1]), ['1', '0', '0']);

  assert.deepEqual(await transport.call('f', {}, { text: 'unfiltered' }), {
    intro: `<img src="${url}/pluginfile.php/5/a/b.png">`,
  });
  assert.deepEqual(settings(forms[2]), ['0', '0', '1']);
});

test('turns [] into {} only where an object is declared', async (t) => {
  const { transport } = await connect(t, answer('{"options":[],"list":[],"rows":[{"extra":[]}]}'));
  const object = { type: ['object', 'null'] };
  const output = {
    type: 'object',
    properties: {
      options: object,
      list: { type: 'array' },
      rows: { type: 'array', items: { type: 'object', properties: { extra: object } } },
    },
  };
  assert.deepEqual(await transport.call('f', {}, { output }), {
    options: {},
    list: [],
    rows: [{ extra: {} }],
  });
});

test('removes credentials from results and from error messages', async (t) => {
  const failing = JSON.stringify({ exception: 'x', errorcode: 'odd', message: `bad ${TOKEN}` });
  const { transport } = await connect(t, async (request, response) => {
    const form = await readForm(request);
    response.end(form.get('wsfunction') === 'fail' ? failing : `{"sitesecret":"s","a":"${TOKEN}"}`);
  });
  assert.deepEqual(await transport.call('ok', {}), { sitesecret: '[redacted]', a: '[redacted]' });
  await assert.rejects(transport.call('fail', {}), { message: 'bad [redacted]', code: 'odd' });
});

test('retries a dropped connection once, and only for reads', async (t) => {
  let requests = 0;
  const { transport } = await connect(t, (request, response) => {
    requests += 1;
    if (requests % 2 === 1) request.socket.destroy();
    else response.end('"second"');
  });
  assert.equal(await transport.call('f', {}, { readOnly: true }), 'second');
  assert.equal(requests, 2);

  await assert.rejects(transport.call('f', {}), failsWith('network', true));
  assert.equal(requests, 3);
});

test('gives up after the second dropped connection', async (t) => {
  let requests = 0;
  const { transport } = await connect(t, (request) => {
    requests += 1;
    request.socket.destroy();
  });
  await assert.rejects(transport.call('f', {}, { readOnly: true }), failsWith('network'));
  assert.equal(requests, 2);
});

test('a refused connection means that a write did not happen', async () => {
  const transport = createTransport({
    url: 'http://127.0.0.1:1',
    token: new Secret(TOKEN),
    timeoutMs: 5_000,
    maxConcurrency: 1,
    fetch: () =>
      Promise.reject(
        new TypeError('fetch failed', {
          cause: Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }),
        }),
      ),
  });
  await assert.rejects(transport.call('f', {}), failsWith('network'));
});

test('times out without a retry, also when the body stalls', async (t) => {
  let requests = 0;
  const stall: RequestListener = (_, response) => {
    requests += 1;
    response.write('{"half":');
  };
  const { transport } = await connect(t, stall, { timeoutMs: 100 });
  await assert.rejects(transport.call('f', {}, { readOnly: true }), failsWith('network'));
  assert.equal(requests, 1);
  await assert.rejects(transport.call('f', {}), failsWith('network', true));
});

test('never sends more than maxConcurrency requests at once', async (t) => {
  let open = 0;
  let most = 0;
  const { transport } = await connect(
    t,
    (_, response) => {
      open += 1;
      most = Math.max(most, open);
      setTimeout(() => {
        open -= 1;
        response.end('1');
      }, 10);
    },
    { maxConcurrency: 2 },
  );
  const results = await Promise.all(Array.from({ length: 7 }, () => transport.call('f', {})));
  assert.equal(results.length, 7);
  assert.equal(most, 2);
});

test('cancels a waiting call without sending it and a running write as unknown', async (t) => {
  let requests = 0;
  let started = () => {};
  const running = new Promise<void>((resolve) => {
    started = resolve;
  });
  const { transport } = await connect(
    t,
    (_, response) => {
      requests += 1;
      started();
      if (requests > 1) response.end('"free again"');
    },
    { maxConcurrency: 1 },
  );
  const first = new AbortController();
  const second = new AbortController();
  const firstFails = assert.rejects(
    transport.call('f', {}, { signal: first.signal }),
    failsWith('cancelled', true),
  );
  const secondFails = assert.rejects(
    transport.call('f', {}, { signal: second.signal }),
    failsWith('cancelled'),
  );
  await running;
  second.abort();
  await secondFails;
  assert.equal(requests, 1);
  first.abort();
  await firstFails;
  assert.equal(await transport.call('f', {}), 'free again');
});

test('does not follow redirects', async (t) => {
  const { transport } = await connect(
    t,
    answer('', { location: 'https://moodle.example/webservice/rest/server.php' }, 303),
  );
  await assert.rejects(transport.call('f', {}), {
    ...failsWith('misconfigured_site'),
    hint: 'The operator must set the site URL to https://moodle.example',
  });
});

test('an upload is not repeated, and its outcome is unknown when the connection breaks', async (t) => {
  let requests = 0;
  const { transport } = await connect(t, (request) => {
    requests += 1;
    request.resume().on('end', () => request.socket.destroy());
  });
  const file = { name: 'n.txt', data: new Uint8Array([1]) };
  await assert.rejects(transport.upload(file), failsWith('network', true));
  assert.equal(requests, 1);
});

test('uploads to the draft area and reports a refused file', async (t) => {
  const replies = [
    '[{"itemid":77,"filename":"n.txt","filesize":2}]',
    '[{"filename":"n.txt","errortype":"filenameexist","error":"File name already exists"}]',
    '{"error":"Invalid token","errorcode":"invalidtoken"}',
  ];
  const { transport } = await connect(t, (request, response) => {
    request.resume();
    response.setHeader('content-type', 'text/plain').end(replies.shift());
  });
  const file = { name: 'n.txt', data: Buffer.from('hi') };
  assert.deepEqual(await transport.upload(file), { itemId: 77, filename: 'n.txt', size: 2 });
  await assert.rejects(transport.upload({ ...file, itemId: 77 }), {
    ...failsWith('invalid_arguments'),
    code: 'filenameexist',
  });
  await assert.rejects(transport.upload(file), failsWith('auth'));
});

test('downloads through the web service script and decodes the file name', async (t) => {
  let requested: string | undefined;
  const { transport, url } = await connect(t, (request, response) => {
    requested = request.url;
    request.resume();
    response.setHeader('content-type', 'text/plain; charset=utf-8');
    const name = Buffer.from('é.txt').toString('latin1');
    response.setHeader('content-disposition', `attachment; filename="${name}"`);
    response.end('{"error":"x","errorcode":"y"}');
  });
  const file = await transport.download(`${url}/pluginfile.php/5/a/%C3%A9.txt?rev=1`, {
    maxBytes: 100,
  });
  assert.equal(requested, '/lms/webservice/pluginfile.php/5/a/%C3%A9.txt?rev=1');
  assert.equal(file.filename, 'é.txt');
  assert.equal(file.mimeType, 'text/plain');
  assert.equal(Buffer.from(file.data).toString(), '{"error":"x","errorcode":"y"}');
});

test('a download that is an error or a web page fails whatever its status', async (t) => {
  const replies = [
    answer('{"error":"Gone","errorcode":"filenotfound"}', {}, 206),
    answer('<html>Log in</html>', { 'content-type': 'text/html; charset=utf-8' }),
  ];
  const { transport, url } = await connect(t, (request, response) =>
    replies.shift()?.(request, response),
  );
  const get = () => transport.download(`${url}/pluginfile.php/5/a/b.txt`, { maxBytes: 100 });
  await assert.rejects(get(), failsWith('not_found'));
  await assert.rejects(get(), failsWith('misconfigured_site'));
});

test('stops a download that is over the limit', async (t) => {
  const { transport, url } = await connect(t, answer('x'.repeat(101)));
  await assert.rejects(
    transport.download(`${url}/pluginfile.php/5/a/b.txt`, { maxBytes: 100 }),
    failsWith('result_too_large'),
  );
});

test('never sends the token anywhere but to a file of this site', async (t) => {
  let requests = 0;
  const { transport, url } = await connect(t, (_, response) => {
    requests += 1;
    response.end();
  });
  const foreign = [
    'https://evil.example/lms/pluginfile.php/5/a/b.txt',
    `${url}@evil.example/pluginfile.php/5/a/b.txt`,
    `${url}/webservice/rest/server.php`,
    `${url}/pluginfile.php/../login/index.php`,
    `${url}/pluginfile.php/%2e%2e/login/index.php`,
    `${url.replace('/lms', '')}/pluginfile.php/5/a/b.txt`,
    `${url}/pluginfile.php/`,
    'not a url',
  ];
  for (const target of foreign) {
    await assert.rejects(
      transport.download(target, { maxBytes: 100 }),
      failsWith('invalid_arguments'),
      target,
    );
  }
  assert.equal(requests, 0);
});

test('site information that is not from Moodle is a configuration error', async (t) => {
  const { transport } = await connect(t, answer('{"hello":"world"}'));
  await assert.rejects(loadSiteInfo(transport), failsWith('misconfigured_site'));
});
