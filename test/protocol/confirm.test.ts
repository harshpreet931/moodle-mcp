import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import type { CallToolResult, Client } from '@modelcontextprotocol/client';
import { connectOverHttp, connectOverStdio, ERAS, type FetchHook, type Person } from './clients.ts';

type Connect = (
  t: TestContext,
  options: { person?: Person; planChangesOnce?: boolean },
) => Promise<Client>;

const overStdio = ERAS.map((era): [string, Connect] => [
  `${era} stdio`,
  (t, { person, planChangesOnce }) =>
    connectOverStdio(t, era, {
      ...(person && { person }),
      args: planChangesOnce ? ['--plan-changes-once'] : [],
    }),
]);

const overModernHttp: [string, Connect] = [
  'modern HTTP',
  async (t, { person, planChangesOnce }) => {
    const asks = person ?? (() => 'cancel');
    const { client, app } = await connectOverHttp(t, 'modern', {
      ...(person && {
        person: (question) => {
          const answer = asks(question);
          if (planChangesOnce) app.plan.summary = 'Delete the quiz "Week 1" and 3 attempts.';
          return answer;
        },
      }),
    });
    return client;
  },
];

for (const [name, connect] of [overModernHttp, ...overStdio]) {
  test(`${name}: the call is carried out once the person approves`, async (t) => {
    const questions: string[] = [];
    const client = await connect(t, {
      person: (question) => {
        questions.push(question);
        return 'accept';
      },
    });
    const result = await deleteActivity(client);
    assert.deepEqual(result.structuredContent, { deleted: true });
    assert.deepEqual(questions, ['Delete the quiz "Week 1".']);
  });

  for (const action of ['decline', 'cancel'] as const) {
    test(`${name}: ${action} changes nothing and says so`, async (t) => {
      const client = await connect(t, { person: () => action });
      const result = await deleteActivity(client);
      assert.equal(result.isError, true);
      assert.match(textOf(result), /nothing was changed/);
    });
  }

  test(`${name}: a plan that changed is shown again`, async (t) => {
    const questions: string[] = [];
    const client = await connect(t, {
      planChangesOnce: true,
      person: (question) => {
        questions.push(question);
        return 'accept';
      },
    });
    const result = await deleteActivity(client);
    assert.deepEqual(result.structuredContent, { deleted: true });
    assert.equal(questions.length, 2);
    assert.match(questions[1] ?? '', /changed since you approved it.*3 attempts/s);
  });

  test(`${name}: a client that cannot ask is refused and told why`, async (t) => {
    const result = await deleteActivity(await connect(t, {}));
    assertCannotAsk(result);
  });
}

test('legacy HTTP: refused even if the client can ask, since the question cannot reach it', async (t) => {
  const { client, app } = await connectOverHttp(t, 'legacy', { person: () => 'accept' });
  assertCannotAsk(await deleteActivity(client));
  assert.deepEqual(app.done, []);
});

/** Rewrites the request that carries the person's answer. */
function rewriteAnswer(change: (params: Record<string, unknown>) => void): FetchHook {
  return async (request, send) => {
    const body = await bodyOf(request);
    if (!isRetry(body)) return send(request);
    change(body.params);
    return send(new Request(request, { method: 'POST', body: JSON.stringify(body) }));
  };
}

async function bodyOf(request: Request): Promise<unknown> {
  const text = await request.clone().text();
  return text ? JSON.parse(text) : undefined;
}

function isRetry(body: unknown): body is { params: Record<string, unknown> } {
  return JSON.stringify(body)?.includes('"requestState"') ?? false;
}

test('altered approval state is rejected', async (t) => {
  const { client, app } = await connectOverHttp(t, 'modern', {
    person: () => 'accept',
    fetch: rewriteAnswer((params) => {
      const [version, payload, signature] = String(params['requestState']).split('.');
      const state = JSON.parse(Buffer.from(payload ?? '', 'base64url').toString());
      state.p.digest = 'digest of something else';
      const forged = Buffer.from(JSON.stringify(state)).toString('base64url');
      params['requestState'] = [version, forged, signature].join('.');
    }),
  });
  await assert.rejects(deleteActivity(client), /Invalid or expired requestState/);
  assert.deepEqual(app.done, []);
});

test('an acceptance without the state proves nothing, so the person is asked again', async (t) => {
  let questions = 0;
  let rewritten = false;
  const { client } = await connectOverHttp(t, 'modern', {
    person: () => {
      questions += 1;
      return questions < 3 ? 'accept' : 'decline';
    },
    fetch: rewriteAnswer((params) => {
      if (rewritten) return;
      rewritten = true;
      delete params['requestState'];
    }),
  });
  assert.deepEqual((await deleteActivity(client)).structuredContent, { deleted: true });
  assert.equal(questions, 2);
});

test('approval of one input is not approval of another', async (t) => {
  let questions = 0;
  const { client, app } = await connectOverHttp(t, 'modern', {
    person: () => {
      questions += 1;
      return questions === 1 ? 'accept' : 'decline';
    },
    fetch: rewriteAnswer((params) => {
      params['arguments'] = { cmid: 6 };
    }),
  });
  assert.equal((await deleteActivity(client)).isError, true);
  assert.equal(questions, 2);
  assert.deepEqual(app.done, []);
});

test('an approval is used once: repeating the approved request asks again', async (t) => {
  let repeated = '';
  const { client, app } = await connectOverHttp(t, 'modern', {
    person: () => 'accept',
    fetch: async (request, send) => {
      const copy = request.clone();
      const isApproved = isRetry(await bodyOf(request));
      const response = await send(request);
      if (isApproved) repeated = await (await send(copy)).text();
      return response;
    },
  });
  assert.deepEqual((await deleteActivity(client)).structuredContent, { deleted: true });
  assert.match(repeated, /"inputRequests"/);
  assert.equal(app.done.length, 1);
});

async function deleteActivity(client: Client): Promise<CallToolResult> {
  return client.callTool({ name: 'moodle_delete_activity', arguments: { cmid: 5 } });
}

function assertCannotAsk(result: CallToolResult): void {
  assert.equal(result.isError, true);
  assert.match(textOf(result), /Nothing was changed.*Week 1.*MOODLE_CONFIRM/s);
}

function textOf(result: CallToolResult): string {
  const [block] = result.content;
  assert.equal(block?.type, 'text');
  return block.text;
}
