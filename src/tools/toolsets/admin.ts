import type { Toolset } from '../types.ts';
import { addCohortMembers, listCohorts, removeCohortMembers } from './admin-cohorts.ts';
import { createCourse, duplicateCourse, listCategories, updateCourse } from './admin-courses.ts';
import { createUser, updateUser } from './admin-users.ts';

export const toolset: Toolset = {
  name: 'admin',
  description: 'Users, courses, categories and cohorts',
  default: false,
  tools: [
    listCategories,
    listCohorts,
    createUser,
    updateUser,
    createCourse,
    updateCourse,
    duplicateCourse,
    addCohortMembers,
    removeCohortMembers,
  ],
};
