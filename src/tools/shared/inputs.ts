import * as z from 'zod/v4';

/** Input fields that mean the same in every tool, so that they also read the same. */
export const cursor = z.string().optional().describe('next_cursor of the previous result');

export const cmid = z
  .int()
  .positive()
  .describe('The number in the URL of the activity: ...view.php?id=17');
