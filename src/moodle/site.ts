import * as z from 'zod/v4';
import { MoodleError } from './types.ts';
import type { MoodleTransport, SiteInfo } from './types.ts';

const siteInfo = z.object({
  sitename: z.string(),
  release: z.string(),
  userid: z.number(),
  username: z.string(),
  fullname: z.string(),
  userissiteadmin: z.boolean().default(false),
  functions: z.array(z.object({ name: z.string() })),
  uploadfiles: z.number().default(0),
  downloadfiles: z.number().default(0),
});

const SITE_INFO = 'core_webservice_get_site_info';

/** Who the token belongs to and what its web service offers. */
export async function loadSiteInfo(
  transport: MoodleTransport,
  signal?: AbortSignal,
): Promise<SiteInfo> {
  const options = { readOnly: true, ...(signal && { signal }) };
  const answer = await transport.call(SITE_INFO, {}, options).catch((error: unknown) => {
    throw explainRefusal(error);
  });
  const parsed = siteInfo.safeParse(answer);
  if (!parsed.success) {
    throw new MoodleError('misconfigured_site', 'The site sent unexpected site information.', {
      hint: 'The operator must check that the site URL is a Moodle site, version 4.1 or later.',
      cause: parsed.error,
    });
  }
  const info = parsed.data;
  return {
    siteName: info.sitename,
    release: info.release,
    userId: info.userid,
    username: info.username,
    fullName: info.fullname,
    isSiteAdmin: info.userissiteadmin,
    functions: new Set(info.functions.map(({ name }) => name)),
    canUpload: info.uploadfiles === 1,
    canDownload: info.downloadfiles === 1,
  };
}

/** Moodle gives one answer to a dozen mistakes in setting up a token. */
function explainRefusal(error: unknown): unknown {
  if (!(error instanceof MoodleError) || error.code !== 'accessexception') return error;
  return new MoodleError(error.kind, `Moodle refused the first call: ${error.message}`, {
    code: error.code,
    hint: [
      'Check in Moodle, under Site administration > Server > Web services, that',
      '- the external service is enabled',
      `- the function ${SITE_INFO} has been added to it`,
      '- the person is one of its authorised users, if it is limited to them',
      '- the token has not expired and allows the IP address of this machine',
      '- the person has the capability webservice/rest:use in the whole site',
    ].join('\n'),
    cause: error,
  });
}
