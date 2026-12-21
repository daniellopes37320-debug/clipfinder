import { createServer } from '../server.js';

export async function makeTestServer(options = {}) {
  const server = createServer({
    validateVideo: async () => ({ duration: 120, width: 1920, height: 1080 }),
    ...options,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const session = await fetch(`${base}/api/session`).then(async (response) => response.json());
  const token = session.csrfToken;
  async function api(path, options = {}) {
    const headers = new Headers(options.headers || {});
    headers.set('x-clipfinder-token', token);
    return fetch(`${base}${path}`, { ...options, headers });
  }
  return {
    server,
    base,
    token,
    api,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
