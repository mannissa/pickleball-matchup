interface ApiRequest {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (body: unknown) => void;
  setHeader?: (name: string, value: string) => void;
}

interface GitHubConfig {
  token: string;
  owner: string;
  repo: string;
  branch: string;
}

interface GitHubContentResponse {
  content?: string;
  sha?: string;
  html_url?: string;
}

interface GitHubCommitListItem {
  sha: string;
  html_url?: string;
  commit?: {
    message?: string;
    author?: { date?: string };
  };
}

interface GitHubPutResponse {
  content?: { sha?: string; html_url?: string };
  commit?: { sha?: string };
}

function getConfig(): GitHubConfig | null {
  const token = process.env.GITHUB_STORE_TOKEN;
  const repoSetting = process.env.GITHUB_STORE_REPO;
  if (!token || !repoSetting) return null;

  let owner = process.env.GITHUB_STORE_OWNER || '';
  let repo = repoSetting;
  if (repoSetting.includes('/')) {
    const [repoOwner, ...rest] = repoSetting.split('/');
    owner = repoOwner || owner;
    repo = rest.join('/');
  }
  if (!owner || !repo) return null;

  return {
    token,
    owner,
    repo,
    branch: process.env.GITHUB_STORE_BRANCH || 'main',
  };
}

function getQueryValue(req: ApiRequest, key: string): string | undefined {
  const value = req.query?.[key];
  return Array.isArray(value) ? value[0] : value;
}

function parseBody(body: unknown): Record<string, unknown> | null {
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    return body as Record<string, unknown>;
  }
  if (typeof body === 'string') {
    try {
      const parsed: unknown = JSON.parse(body);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function normalizePath(input: string): string | null {
  const path = input.trim().replace(/^\/+/, '');
  if (!path || path.includes('..') || path.includes('\\')) return null;
  return path;
}

function isAuthorized(req: ApiRequest): boolean {
  const required = process.env.STORE_API_KEY;
  if (!required) return true;

  const rawHeader = req.headers?.['x-store-key'] ?? req.headers?.authorization;
  const headerValue = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (!headerValue) return false;
  const provided = headerValue.startsWith('Bearer ') ? headerValue.slice(7) : headerValue;
  return provided === required;
}

function githubHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'generic-github-text-store',
  };
}

function contentsUrl(config: GitHubConfig, path: string): string {
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  return `https://api.github.com/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/contents/${encodedPath}`;
}

async function getExistingFile(
  config: GitHubConfig,
  path: string
): Promise<{ status: number; sha?: string; content?: string; error?: string }> {
  const response = await fetch(
    `${contentsUrl(config, path)}?ref=${encodeURIComponent(config.branch)}`,
    { headers: githubHeaders(config.token) }
  );
  if (response.status === 404) return { status: 404 };
  if (!response.ok) {
    const text = await response.text();
    return { status: response.status, error: `GitHub API error: ${text}` };
  }
  const data = (await response.json()) as GitHubContentResponse | GitHubContentResponse[];
  if (Array.isArray(data)) {
    return { status: 400, error: 'Path is a directory; specify a file path' };
  }
  return {
    status: 200,
    sha: data.sha,
    content: data.content
      ? Buffer.from(data.content.replace(/\n/g, ''), 'base64').toString('utf8')
      : '',
  };
}

function readSyncEpoch(content: string | undefined): number | null {
  if (!content) return null;
  try {
    const parsed: unknown = JSON.parse(content);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const epoch = (parsed as { syncEpoch?: unknown }).syncEpoch;
    if (typeof epoch !== 'number' || !Number.isFinite(epoch) || epoch <= 0) return null;
    return Math.floor(epoch);
  } catch {
    return null;
  }
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (!isAuthorized(req)) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  const config = getConfig();
  if (!config) {
    res.status(500).json({
      error:
        'GitHub store is not configured. Set GITHUB_STORE_TOKEN and GITHUB_STORE_REPO (owner/repo) in Vercel environment variables.',
    });
    return;
  }

  const method = (req.method || 'GET').toUpperCase();

  try {
    if (method === 'GET') {
      res.setHeader?.('Cache-Control', 'no-store');
      const rawPath = getQueryValue(req, 'path');
      if (!rawPath) {
        res.status(400).json({ error: 'Missing required query parameter: path' });
        return;
      }
      const path = normalizePath(rawPath);
      if (!path) {
        res.status(400).json({ error: 'Invalid path' });
        return;
      }

      const response = await fetch(
        `${contentsUrl(config, path)}?ref=${encodeURIComponent(config.branch)}`,
        { headers: githubHeaders(config.token) }
      );
      if (response.status === 404) {
        res.status(404).json({ error: 'Not found', path });
        return;
      }
      if (!response.ok) {
        const text = await response.text();
        res.status(response.status).json({ error: `GitHub API error: ${text}` });
        return;
      }

      const data = (await response.json()) as GitHubContentResponse | GitHubContentResponse[];
      if (Array.isArray(data)) {
        res.status(400).json({ error: 'Path is a directory; specify a file path' });
        return;
      }

      const result: {
        path: string;
        content: string;
        sha?: string;
        url?: string;
        history?: Array<{ sha: string; message?: string; date?: string; url?: string }>;
      } = {
        path,
        content: data.content ? Buffer.from(data.content.replace(/\n/g, ''), 'base64').toString('utf8') : '',
        sha: data.sha,
        url: data.html_url,
      };

      const includeHistory = getQueryValue(req, 'history');
      if (includeHistory && includeHistory !== '0' && includeHistory !== 'false') {
        const commitsResponse = await fetch(
          `https://api.github.com/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(
            config.repo
          )}/commits?path=${encodeURIComponent(path)}&sha=${encodeURIComponent(config.branch)}&per_page=20`,
          { headers: githubHeaders(config.token) }
        );
        if (commitsResponse.ok) {
          const commits = (await commitsResponse.json()) as GitHubCommitListItem[];
          result.history = commits.map(commit => ({
            sha: commit.sha,
            message: commit.commit?.message,
            date: commit.commit?.author?.date,
            url: commit.html_url,
          }));
        }
      }

      res.status(200).json(result);
      return;
    }

    if (method === 'PUT' || method === 'POST') {
      const payload = parseBody(req.body);
      const rawPath =
        (typeof payload?.path === 'string' ? payload.path : undefined) ?? getQueryValue(req, 'path');
      if (!rawPath) {
        res.status(400).json({ error: 'Missing required field: path' });
        return;
      }
      const path = normalizePath(rawPath);
      if (!path) {
        res.status(400).json({ error: 'Invalid path' });
        return;
      }
      if (typeof payload?.content !== 'string') {
        res.status(400).json({ error: 'Missing required string field: content' });
        return;
      }
      const content = payload.content;
      const message =
        typeof payload?.message === 'string' && payload.message.trim()
          ? payload.message
          : `Update ${path}`;

      for (let attempt = 0; attempt < 3; attempt++) {
        const existing = await getExistingFile(config, path);
        if (existing.status !== 404 && existing.status !== 200) {
          res.status(existing.status).json({ error: existing.error || 'Failed to read existing file' });
          return;
        }

        const existingEpoch = readSyncEpoch(existing.content);
        if (existingEpoch !== null) {
          const incomingEpoch = readSyncEpoch(content);
          if (incomingEpoch === null || incomingEpoch < existingEpoch) {
            res.status(409).json({
              error: `Stale client rejected: syncEpoch ${incomingEpoch ?? 'missing'} is older than ${existingEpoch}`,
            });
            return;
          }
        }

        const body: Record<string, unknown> = {
          message,
          content: Buffer.from(content, 'utf8').toString('base64'),
          branch: config.branch,
        };
        if (existing.sha) body.sha = existing.sha;

        const putResponse = await fetch(contentsUrl(config, path), {
          method: 'PUT',
          headers: githubHeaders(config.token),
          body: JSON.stringify(body),
        });

        if (putResponse.status === 409 && attempt < 2) continue;

        if (!putResponse.ok) {
          const text = await putResponse.text();
          res.status(putResponse.status).json({ error: `GitHub API error: ${text}` });
          return;
        }

        const data = (await putResponse.json()) as GitHubPutResponse;
        res.status(200).json({
          ok: true,
          path,
          sha: data.content?.sha,
          commit: data.commit?.sha,
          url: data.content?.html_url,
        });
        return;
      }
      res.status(409).json({ error: 'Could not update file after retries' });
      return;
    }

    if (method === 'DELETE') {
      const payload = parseBody(req.body);
      const rawPath =
        (typeof payload?.path === 'string' ? payload.path : undefined) ?? getQueryValue(req, 'path');
      if (!rawPath) {
        res.status(400).json({ error: 'Missing required field: path' });
        return;
      }
      const path = normalizePath(rawPath);
      if (!path) {
        res.status(400).json({ error: 'Invalid path' });
        return;
      }
      const message =
        typeof payload?.message === 'string' && payload.message.trim()
          ? payload.message
          : `Delete ${path}`;

      const existing = await getExistingFile(config, path);
      if (existing.status === 404) {
        res.status(404).json({ error: 'Not found', path });
        return;
      }
      if (existing.status !== 200 || !existing.sha) {
        res.status(existing.status).json({ error: existing.error || 'Failed to read existing file' });
        return;
      }

      const deleteResponse = await fetch(contentsUrl(config, path), {
        method: 'DELETE',
        headers: githubHeaders(config.token),
        body: JSON.stringify({ message, sha: existing.sha, branch: config.branch }),
      });
      if (!deleteResponse.ok) {
        const text = await deleteResponse.text();
        res.status(deleteResponse.status).json({ error: `GitHub API error: ${text}` });
        return;
      }
      res.status(200).json({ ok: true, path });
      return;
    }

    res.status(405).json({ error: 'Method not allowed' });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Unexpected error' });
  }
}
