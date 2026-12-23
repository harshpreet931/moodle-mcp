import type { Toolset } from '../types.ts';
import { toolset as site } from './site.ts';
import { toolset as courses } from './courses.ts';
import { toolset as people } from './people.ts';
import { toolset as progress } from './progress.ts';
import { toolset as assignments } from './assignments.ts';
import { toolset as quizzes } from './quizzes.ts';
import { toolset as forums } from './forums.ts';
import { toolset as messaging } from './messaging.ts';
import { toolset as editing } from './editing.ts';
import { toolset as authoring } from './authoring.ts';
import { toolset as enrolment } from './enrolment.ts';
import { toolset as groups } from './groups.ts';
import { toolset as admin } from './admin.ts';
import { toolset as reports } from './reports.ts';

/** In the order tools are listed to clients. */
export const toolsets: Toolset[] = [
  site,
  courses,
  people,
  progress,
  assignments,
  quizzes,
  forums,
  messaging,
  editing,
  authoring,
  enrolment,
  groups,
  admin,
  reports,
];
