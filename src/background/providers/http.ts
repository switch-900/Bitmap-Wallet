type FetchResult = {
  ok: boolean;
  status: number;
  statusText: string;
  url: string;
  headers: Record<string, string>;
  bodyText?: string;
  bodyJson?: any;
};

export type FetchJsonOptions = {
  method?: string;
  headers?: Record<string, string>;
  body?: any;
  timeoutMs?: number;
  expect?: 'json' | 'text' | 'auto';
};

export async function fetchWithTimeout(url: string, options: FetchJsonOptions = {}): Promise<Response> {
  const controller = new AbortController();
  const timeoutMs = typeof options.timeoutMs === 'number' ? options.timeoutMs : 20_000;
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      method: options.method || 'GET',
      headers: options.headers,
      body: options.body,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(id);
  }
}

export async function fetchAuto(url: string, options: FetchJsonOptions = {}): Promise<FetchResult> {
  const res = await fetchWithTimeout(url, options);
  const headers = Object.fromEntries(res.headers.entries());
  const contentType = (headers['content-type'] || '').toLowerCase();
  const expect = options.expect || 'auto';

  let bodyText: string | undefined;
  let bodyJson: any | undefined;

  const tryJson = expect === 'json' || (expect === 'auto' && contentType.includes('application/json'));
  if (tryJson) {
    try {
      bodyJson = await res.json();
    } catch {
      try {
        bodyText = await res.text();
      } catch {
        bodyText = undefined;
      }
    }
  } else {
    try {
      bodyText = await res.text();
    } catch {
      bodyText = undefined;
    }
    if (expect === 'auto' && bodyText) {
      // attempt JSON parse if server lied about content-type
      try {
        bodyJson = JSON.parse(bodyText);
      } catch {
        // ignore
      }
    }
  }

  return {
    ok: res.ok,
    status: res.status,
    statusText: res.statusText,
    url: res.url,
    headers,
    bodyText,
    bodyJson,
  };
}

export function isRetryableHttpStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}
