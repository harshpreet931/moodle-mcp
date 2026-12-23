/** Words that say nothing about what is wanted. Left out before stemming: "note" becomes "not". */
const IGNORED = new Set(
  (
    'a about an and any are as at be been by can certain could did different do does each every for from had has have i ' +
    'is it its me my need not of on one or other our own particular please s same should so some somebody someone someones ' +
    'something that the their them then there these they this to us was we were will with would you your'
  ).split(' '),
);

/** Lower-case word stems in order, without words that carry no meaning. */
export function toStems(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== '' && !IGNORED.has(word))
    .map(stem);
}

/** Moodle runs words together in parameter names: `courseids`, `discussionid`. */
export function parameterStems(name: string): string[] {
  return toStems(name.replace(/^([a-z]{3,})ids?$/, '$1'));
}

/**
 * Brings the forms of a word together: grade, grades, grading, graded; enrol, enroll, enrolled.
 * The result only has to be the same for each form, so it need not be a word.
 */
function stem(word: string): string {
  const singular = word
    .replace(/([^aeiou])ie[sd]$/, '$1y')
    .replace(/(ss|sh|ch|x|zz)es$/, '$1')
    .replace(/([^sui])s$/, '$1');
  const base = singular.replace(/^(.*[aeiouy].*)(?:ing|ed)$/, '$1');
  return base.replace(/([^aeiou])\1$/, '$1').replace(/(..)e$/, '$1');
}
