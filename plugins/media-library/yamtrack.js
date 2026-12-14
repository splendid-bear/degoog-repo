// Targets Yamtrack dev API at 133c7c2956aad02b5d91de88c4420dcdcc1c1613,
// src/api/{serializers,helpers,urls,authentication}.py (not release 0.26.3).
const STATUSES = ['Planning', 'In progress', 'Paused', 'Completed', 'Dropped'];
const REASONS = {
  http: 'HTTP request failed', timeout: 'Request timed out',
  network: 'Network, TLS or redirect failure', json: 'Invalid JSON response',
  invalidconfig: 'Invalid Yamtrack configuration',
};

export class YamtrackError extends Error {
  constructor(kind = 'network', status) {
    const category = Object.hasOwn(REASONS, kind) ? kind : 'network';
    const code = category === 'http' && Number.isInteger(status) && status >= 100 && status <= 599
      ? status : undefined;
    super(code ? `HTTP ${code}` : REASONS[category]);
    this.name = 'YamtrackError';
    this.kind = category;
    this.reason = this.message;
    if (code) this.status = code;
  }
}

const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const count = (v) => Number.isSafeInteger(v) && v >= 0 ? v : null;
const score = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 10 ? v : null;
const statusCode = (v) => Number.isInteger(v) && v >= 0 && v <= 4 ? v : null;
const status = (v) => STATUSES[statusCode(v)] ?? 'Unknown';
function date(v) {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}(?:T[\d:.]+(?:Z|[+-]\d{2}:\d{2}))?$/.test(v) &&
    Number.isFinite(Date.parse(v)) ? v : null;
}
const time = (v) => Date.parse(date(v) ?? '') || 0;
const recent = (v) => time(v.progressed_at) || time(v.created) || time(v.created_at);
const ordered = (values) => values.filter(object).slice().sort((a, b) => recent(b) - recent(a));
function consumption(v = {}) {
  return {
    status: status(v.status), score: score(v.score), progress: count(v.progress),
    startedAt: date(v.start_date), finishedAt: date(v.end_date), progressedAt: date(v.progressed_at),
  };
}
const FIELDS = {
  status: ['Status', (v) => statusCode(v) === null ? null : status(v)],
  progress: ['Progress', count], score: ['Score', score],
  start_date: ['Started', date], end_date: ['Finished', date],
};
function changes(values) {
  return values.filter(object).map((entry) => ({
    timestamp: date(entry.timestamp),
    fields: (Array.isArray(entry.changes) ? entry.changes : []).filter(object)
      .filter((change) => Object.hasOwn(FIELDS, change.field))
      .map((change) => {
        const [label, normalize] = FIELDS[change.field];
        return { field: change.field, label,
          oldValue: normalize(change.old_value), newValue: normalize(change.new_value) };
      }).filter((field) => field.oldValue !== null || field.newValue !== null),
  })).filter((entry) => entry.timestamp && entry.fields.length)
    .sort((a, b) => time(b.timestamp) - time(a.timestamp)).slice(0, 8);
}

export function createYamtrackClient(settings = {}, fetchFn = globalThis.fetch) {
  if (!object(settings)) throw new YamtrackError('invalidconfig');
  const { yamtrackUrl, yamtrackToken } = settings;
  if ((yamtrackUrl != null && typeof yamtrackUrl !== 'string') ||
      (yamtrackToken != null && typeof yamtrackToken !== 'string')) throw new YamtrackError('invalidconfig');
  const raw = yamtrackUrl?.trim();
  const token = yamtrackToken?.trim();
  let base;
  if (raw) {
    try {
      base = new URL(raw);
      if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password ||
          raw.includes('?') || raw.includes('#')) throw new Error();
      base.pathname = base.pathname.replace(/\/+$/, '') + '/';
    } catch { throw new YamtrackError('invalidconfig'); }
  }
  if (token && /\s/.test(token)) throw new YamtrackError('invalidconfig');

  async function get(path, signal) {
    try {
      const response = await fetchFn(new URL(path, base).href, {
        method: 'GET', headers: { Authorization: `Bearer ${token}` }, redirect: 'error', signal,
      });
      if (!response.ok) throw new YamtrackError('http', response.status);
      try { return await response.json(); }
      catch (error) {
        if (signal.aborted) throw new YamtrackError('timeout');
        if (error instanceof SyntaxError) throw new YamtrackError('json');
        throw new YamtrackError('network');
      }
    } catch (error) {
      if (signal.aborted) throw new YamtrackError('timeout');
      if (error instanceof YamtrackError) throw error;
      throw new YamtrackError('network');
    }
  }

  return {
    async profile(type, tmdbId) {
      if (!base || !token || !['movie', 'tv'].includes(type) ||
          !['string', 'number'].includes(typeof tmdbId) || !/^[0-9]+$/.test(String(tmdbId)) ||
          !Number.isSafeInteger(Number(tmdbId)) || Number(tmdbId) <= 0) return null;
      // One deadline covers detail, both parallel histories, and body parsing.
      const controller = new AbortController();
      let timer;
      let partial;
      const deadline = new Promise((resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          if (partial) resolve({ ...partial, historyUnavailable: true });
          else reject(new YamtrackError('timeout'));
        }, 4000);
      });
      const work = async () => {
        const path = `api/v1/media/${type}/tmdb/${tmdbId}/`;
        const detail = await get(path, controller.signal);
        if (!object(detail) || typeof detail.tracked !== 'boolean' ||
            (detail.tracked && !Array.isArray(detail.consumptions))) throw new YamtrackError('json');
        const records = ordered(Array.isArray(detail.consumptions) ? detail.consumptions : []);
        const latest = detail.tracked ? records[0] : undefined;
        const result = {
          tracked: detail.tracked, ...consumption(latest), statusCode: statusCode(latest?.status),
          totalProgress: count(detail.max_progress),
          consumptionCount: detail.tracked ? count(detail.consumptions_number) : 0,
          history: [], changes: [], historyUnavailable: false, href: base.href,
        };
        if (!detail.tracked) { result.status = 'Untracked'; return result; }
        result.history = records.slice(0, 6).map(consumption);
        partial = result;
        const history = async (suffix, limit) => {
          try {
            const data = await get(`${path}${suffix}/?limit=${limit}`, controller.signal);
            if (!object(data) || !Array.isArray(data.results)) throw new YamtrackError('json');
            return data.results;
          } catch { result.historyUnavailable = true; return null; }
        };
        const [watches, edits] = await Promise.all([history('history', 6), history('changes_history', 8)]);
        result.history = ordered(watches ?? records).slice(0, 6).map(consumption);
        result.changes = changes(edits ?? []);
        return result;
      };
      try { return await Promise.race([work(), deadline]); }
      finally { clearTimeout(timer); }
    },
  };
}
