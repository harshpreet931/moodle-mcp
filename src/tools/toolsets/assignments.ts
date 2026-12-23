import type { Toolset } from '../types.ts';
import { grantExtension } from './assignments-extension.ts';
import { getSubmission } from './assignments-get.ts';
import { gradeSubmission } from './assignments-grade.ts';
import { listAssignments, listSubmissions } from './assignments-list.ts';
import { saveSubmission, submitForGrading } from './assignments-submit.ts';

export const toolset: Toolset = {
  name: 'assignments',
  description: 'Assignments, submissions and grading',
  default: true,
  tools: [
    listAssignments,
    listSubmissions,
    getSubmission,
    gradeSubmission,
    grantExtension,
    saveSubmission,
    submitForGrading,
  ],
};
