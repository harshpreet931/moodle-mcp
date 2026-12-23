import type { JsonSchema } from '../json-schema.ts';

/** PHP encodes an empty object as `[]`. Restores `{}` where the schema declares an object. */
export function restoreObjects(value: unknown, schema: JsonSchema | null | undefined): unknown {
  if (!schema || typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) {
    if (value.length === 0 && declaresObject(schema)) return {};
    return value.map((item) => restoreObjects(item, schema.items));
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      restoreObjects(child, schema.properties?.[key]),
    ]),
  );
}

function declaresObject({ type }: JsonSchema): boolean {
  return Array.isArray(type) ? type.includes('object') : type === 'object';
}

/** File links for web services need a token; the plain ones open in the user's own browser. */
export function toBrowserLinks(value: unknown, siteUrl: string): unknown {
  if (typeof value === 'string') {
    return value.replaceAll(`${siteUrl}/webservice/pluginfile.php`, `${siteUrl}/pluginfile.php`);
  }
  if (Array.isArray(value)) return value.map((item) => toBrowserLinks(item, siteUrl));
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [key, toBrowserLinks(child, siteUrl)]),
  );
}
