import { createServerFactory } from '../../src/mcp/server.ts';
import { serveOverStdio } from '../../src/mcp/stdio.ts';
import { fakeApplication } from './fake-application.ts';

const app = fakeApplication();
// The parent process cannot reach `app`, so this stands for data changing after the first question.
if (process.argv.includes('--plan-changes-once')) {
  const invoke = app.invoke.bind(app);
  let calls = 0;
  app.invoke = (tool, input, options) => {
    calls += 1;
    if (calls === 2) app.plan.summary = 'Delete the quiz "Week 1" and 3 attempts.';
    return invoke(tool, input, options);
  };
}
serveOverStdio(createServerFactory(app, { version: '0.0.0' }));
