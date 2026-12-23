import type { Toolset } from '../types.ts';
import { getProgress, setCompletion } from './progress-completion.ts';
import { listDeadlines } from './progress-deadlines.ts';
import { createEvent } from './progress-events.ts';
import { getGrades } from './progress-grades.ts';

export const toolset: Toolset = {
  name: 'progress',
  description: 'Deadlines, grades, completion and calendar',
  default: true,
  tools: [listDeadlines, getGrades, getProgress, setCompletion, createEvent],
};
