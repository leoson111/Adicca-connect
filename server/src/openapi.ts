import { z } from 'zod';

// Builds the OpenAPI document from the same Zod schemas the handlers use for validation.
interface Op { summary: string; tag: string; auth?: 'staff' | 'admin' | 'none'; body?: z.ZodType; query?: z.ZodType; params?: string[] }
const ops: Array<{ method: string; path: string; op: Op }> = [];

export function doc(method: string, path: string, op: Op) { ops.push({ method, path, op }); }

export function openapiDocument(serverUrl: string) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const { method, path, op } of ops) {
    const p = path.replace(/:(\w+)/g, '{$1}');
    const parameters: unknown[] = (op.params ?? []).map((n) => ({ name: n, in: 'path', required: true, schema: { type: 'string' } }));
    if (op.query) {
      const js = z.toJSONSchema(op.query, { io: 'input', unrepresentable: 'any' }) as { properties?: Record<string, unknown> };
      for (const [n, schema] of Object.entries(js.properties ?? {})) parameters.push({ name: n, in: 'query', required: false, schema });
    }
    (paths[p] ??= {})[method.toLowerCase()] = {
      tags: [op.tag],
      summary: op.summary,
      security: op.auth === 'none' ? [] : [{ cookieAuth: [], csrfHeader: [] }],
      ...(parameters.length ? { parameters } : {}),
      ...(op.body ? { requestBody: { required: true, content: { 'application/json': { schema: z.toJSONSchema(op.body, { io: 'input', unrepresentable: 'any' }) } } } } : {}),
      responses: {
        200: { description: 'Success' },
        400: { description: 'Invalid input', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
        401: { description: 'Sign in required' },
        403: { description: op.auth === 'admin' ? 'Super Administrator only, or missing CSRF header' : 'Forbidden or missing CSRF header' },
        404: { description: 'Not found' },
        429: { description: 'Rate limited' },
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: { title: 'ADICCA Connect API', version: '1.0.0', description: 'REST API for ADICCA Connect. Real-time signalling uses the WebSocket endpoint /ws (see docs/signalling-protocol.md).' },
    servers: [{ url: serverUrl }],
    components: {
      securitySchemes: {
        cookieAuth: { type: 'apiKey', in: 'cookie', name: 'ac_session' },
        csrfHeader: { type: 'apiKey', in: 'header', name: 'x-adicca-csrf', description: 'Must be "1" on every non-GET request' },
      },
      schemas: { Error: { type: 'object', properties: { error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' } } } } } },
    },
    paths,
  };
}
