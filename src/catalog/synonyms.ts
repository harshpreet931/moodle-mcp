/**
 * What people say, and the words Moodle uses for it. One way only: searching for the Moodle word
 * does not bring in the everyday one. Phrases are matched before single words, in any inflection,
 * after words such as "a", "my" and "someone" have been dropped.
 * Add an entry for a concept Moodle names differently, never for one particular question.
 */
export const SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  // Doing things
  accept: ['approve', 'confirm'],
  add: ['create', 'new', 'save'],
  allow: ['unlock', 'enable'],
  bring: ['import'],
  change: ['update', 'set', 'edit'],
  clear: ['delete', 'reset'],
  copy: ['duplicate'],
  create: ['add', 'new'],
  delete: ['remove'],
  disable: ['state', 'status'],
  edit: ['update'],
  email: ['send'],
  enable: ['state', 'status'],
  end: ['finish', 'complete'],
  erase: ['delete'],
  find: ['search'],
  hide: ['visible'],
  join: ['enrol'],
  kick: ['unenrol', 'remove'],
  make: ['create', 'add', 'new'],
  modify: ['update', 'edit'],
  open: ['view', 'launch'],
  put: ['add', 'move'],
  register: ['create', 'enrol'],
  remove: ['delete', 'unassign', 'unenrol'],
  rename: ['update', 'name'],
  run: ['retrieve'],
  follow: ['subscription'],
  star: ['favourite'],
  split: ['create', 'add'],
  start: ['launch', 'add'],
  stop: ['end', 'lock'],
  subscribe: ['subscription'],
  suspend: ['update', 'suspended'],
  take: ['enrolled'],
  unsubscribe: ['subscription'],
  write: ['create', 'add'],
  'fill in': ['launch', 'process', 'submit'],
  'give feedback': ['grade', 'feedback'],
  'hand in': ['submit', 'submission', 'assign'],
  'kick out': ['unenrol'],
  'leave course': ['unenrol'],
  'let in': ['enrol'],
  'log in': ['login', 'auth'],
  'log out': ['session'],
  'look up': ['search'],
  'mark complete': ['completion'],
  'mark done': ['completion'],
  'sign up': ['enrol', 'signup'],
  'switch off': ['disable', 'state', 'status'],
  'switch on': ['enable', 'state', 'status'],
  'take away': ['remove', 'unassign', 'delete'],
  'take out': ['remove', 'delete', 'unenrol'],
  'turn in': ['submit', 'submission', 'assign'],
  'turn off': ['disable', 'state', 'status'],
  'turn on': ['enable', 'state', 'status'],

  // People
  account: ['user'],
  child: ['user'],
  class: ['course', 'enrolled'],
  classmate: ['enrolled', 'user'],
  learner: ['user', 'student'],
  member: ['user'],
  participant: ['enrolled', 'user'],
  people: ['user', 'member'],
  person: ['user'],
  pupil: ['user', 'student'],
  role: ['assign'],
  staff: ['user', 'role'],
  student: ['user', 'enrolled'],
  teacher: ['user', 'role'],
  who: ['user', 'member', 'participant'],
  'who in': ['enrolled', 'user', 'member'],

  // Courses and what is in them
  announcement: ['forum', 'discussion'],
  document: ['file', 'resource'],
  folder: ['file'],
  material: ['content', 'resource', 'file'],
  module: ['activity', 'cm'],
  activity: ['module', 'cm', 'content'],
  page: ['content'],
  section: ['content'],
  subject: ['course'],
  topic: ['section', 'discussion'],
  'what in': ['content'],

  // Assessment
  answer: ['response', 'attempt', 'review'],
  assess: ['evaluate', 'grade', 'assessment'],
  assessment: ['assign', 'quiz'],
  correct: ['review'],
  assignment: ['assign'],
  coursework: ['assign'],
  essay: ['assign', 'submission'],
  exam: ['quiz'],
  fail: ['grade'],
  gradebook: ['grade'],
  homework: ['assign'],
  mark: ['grade'],
  paper: ['submission'],
  pass: ['grade'],
  points: ['mark', 'grade'],
  result: ['grade', 'report', 'attempt'],
  resubmit: ['revert', 'draft', 'attempt'],
  retake: ['override', 'attempt'],
  score: ['grade'],
  submission: ['assign'],
  test: ['quiz'],
  work: ['submission', 'assign'],
  wrong: ['review'],
  'change deadline': ['update', 'override', 'activity'],
  'change due': ['update', 'override', 'activity'],
  'extend deadline': ['extension', 'override'],
  'extend due': ['extension', 'override'],
  'extra attempt': ['override', 'attempt'],
  'extra time': ['extension', 'override'],
  'longer time': ['extension', 'override'],
  'more time': ['extension', 'override'],
  'real name': ['identity'],
  anonymous: ['blind', 'identity'],

  // Time
  agenda: ['calendar', 'event'],
  deadline: ['due', 'timesort', 'upcoming'],
  due: ['timesort', 'upcoming', 'calendar'],
  late: ['extension', 'override'],
  postpone: ['extension', 'day'],
  recently: ['recent'],
  schedule: ['calendar', 'event'],
  latest: ['recent'],

  // Talking
  chat: ['message', 'conversation'],
  inbox: ['message', 'conversation'],
  thread: ['discussion'],
  reply: ['post'],
  respond: ['post', 'response'],

  // Progress
  award: ['badge'],
  certificate: ['badge'],
  complete: ['completion'],
  done: ['completion', 'complete'],
  finish: ['completion'],
  progress: ['completion'],
  skill: ['competency'],

  // Activities known by another name
  conference: ['bigbluebuttonbn', 'meeting'],
  'interactive content': ['h5pactivity', 'h5p'],
  'live session': ['bigbluebuttonbn', 'meeting'],
  meeting: ['bigbluebuttonbn'],
  'peer assessment': ['workshop'],
  'peer review': ['workshop', 'assessment'],
  poll: ['choice'],
  questionnaire: ['feedback'],
  record: ['entry', 'bigbluebuttonbn'],
  survey: ['feedback'],
  video: ['bigbluebuttonbn'],
  vote: ['choice', 'response'],
  webinar: ['bigbluebuttonbn', 'meeting'],
  'external tool': ['lti', 'tool'],

  // Administration
  audit: ['report'],
  gdpr: ['privacy', 'dataprivacy'],
  personal: ['dataprivacy', 'private'],
  photo: ['picture'],
  avatar: ['picture'],
  privacy: ['dataprivacy', 'policy'],
  setup: ['tree', 'item'],
  version: ['info'],
};

/** Words that matter only inside a phrase above, or not at all. */
export const PARTICLES = words(`
  how what when where which who
  check get list look see show view
  in into new off out site up
`);

/** Words that ask for information. A request without them that has a word below asks for a change. */
export const ASKING = words(`
  how what when where which who
  check count find get list look read search see show view
`);

export const CHANGING = words(`
  accept add allow approve assign block bulk cancel change clear close confirm copy create decline
  delete deny disable duplicate edit email enable end enter enrol erase extend finish give hand hide
  import invite join kick leave let lock make move mute open pin post put rate register remove rename
  reopen reply reset save send set sign split star start stop submit suspend take tell turn unenrol
  unlock update upload vote write
`);

function words(text: string): readonly string[] {
  return text.trim().split(/\s+/);
}
