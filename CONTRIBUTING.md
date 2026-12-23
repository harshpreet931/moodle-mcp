# Contributing

Bug reports are most useful with the output of `node dist/cli.js doctor` and your Moodle version. Do not
paste a token, or anything about real students.

## Set up

The server runs on Node.js 21 and later, but the tests and scripts are run as TypeScript and need
Node.js 24. `scripts/setup.sh` prepares the rest. The steps one by one need Docker, and a Moodle
checkout with Composer dependencies at `../moodle` or in `MOODLE_SRC`.

```sh
npm ci
npm run moodle:setup    # a throwaway Moodle on http://localhost:8420, with tokens for each role
npm run moodle:demo     # optional: fills it with a small school to try things on
npm run check           # types, lint, format, unit and protocol tests; needs no Moodle
npm run test:contract   # builds, then tests against that Moodle; cleans up after itself
npm run dev -- doctor   # run from source
```

`moodle:demo` adds nine courses, some fifty invented people and their work. It writes
`docker/demo-manifest.json`: tokens, ids, and the expected answers to everyday questions, read from the
database. Repeating it adds only what is missing and reads the answers again. With `-- --fresh` it
deletes the demo courses and builds them again, with dates relative to today.

The function catalogue is built with `npm run catalog` from three sources: names, types and defaults
from a dump of a real Moodle, the reviewed risks in `catalog/classification.json`, and our own
descriptions in `catalog/descriptions`. For a new Moodle release, run `npm run moodle:setup` against it, then
classify and describe the new functions. Describe them in your own words; do not copy Moodle's texts.
[Updating the catalogue](docs/ARCHITECTURE.md#updating-the-catalogue) has the steps.

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains the design, and
[docs/adding-a-tool.md](docs/adding-a-tool.md) how to extend it.

## Before a pull request

- `npm run check` passes. If you changed what is sent to Moodle, `npm run test:contract` passes too.
- A new tool saves calls or prevents mistakes. If it only renames one function of Moodle, improve the
  catalogue instead.
- What you write yourself is under the licence of the part it is in.

## Licences

The server is under the [Apache License 2.0](LICENSE). It is a separate program that talks to Moodle over
HTTP, and its function catalogue describes Moodle's functions in our own words.

Two parts are under the [GPL, version 3 or later](moodle-plugin/mcpbridge/LICENSE), like Moodle, because
they run inside Moodle and use its code:

- the companion plugin in `moodle-plugin/`
- the PHP scripts in `docker/`, which set up and export from the development site

Neither is in the npm package, which is not published yet. Descriptions that the server reads from your
own site while it runs are that site's texts and are not part of this project.
