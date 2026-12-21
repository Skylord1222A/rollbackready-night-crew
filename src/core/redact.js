export const REDACTED = '[REDACTED]';

const TOKEN_RULES = [
  { name: 'stripe_key', re: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{8,}\b/g },
  { name: 'github_token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g },
  { name: 'github_pat', re: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g },
  { name: 'aws_access_key', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'slack_token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { name: 'google_api_key', re: /\bAIza[0-9A-Za-z_-]{20,}\b/g },
  { name: 'bearer_token', re: /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/g },
  { name: 'private_key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
];

const URL_CREDS_RE = /\b([a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:)([^/\s@]+)(@)/gi;

const ASSIGNMENT_RE =
  /\b([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[_-]?key|private[_-]?key|access[_-]?key|credential|auth[_-]?key|dsn)[A-Za-z0-9_.-]*)(\s*[:=]\s*)(['"]?)([^\s'"`,;#]{4,})\3/gi;

function looksSecretValue(value) {
  if (value.length < 6) return false;
  if (value === REDACTED) return false;
  if (/^(?:string|number|boolean|true|false|null|undefined|object|function|array|unknown|any|void)$/i.test(value)) {
    return false;
  }
  if (/^(?:<[^>]*>|your[_-].*|change[_-]?me.*|example.*|placeholder.*|todo.*|x{3,}|\*{3,}|\.{3})$/i.test(value)) {
    return false;
  }
  const hasLetter = /[A-Za-z]/.test(value);
  const hasDigit = /[0-9]/.test(value);
  if (hasLetter && hasDigit) return true;
  return /^[A-Za-z0-9_\-+/=]{12,}$/.test(value) && hasLetter;
}

export function redactText(input) {
  if (typeof input !== 'string' || input.length === 0) return { text: input, count: 0 };
  let text = input;
  let count = 0;
  for (const rule of TOKEN_RULES) {
    text = text.replace(rule.re, () => {
      count += 1;
      return REDACTED;
    });
  }
  text = text.replace(URL_CREDS_RE, (_m, prefix, _secret, at) => {
    count += 1;
    return `${prefix}${REDACTED}${at}`;
  });
  text = text.replace(ASSIGNMENT_RE, (m, key, sep, quote, value) => {
    if (!looksSecretValue(value)) return m;
    count += 1;
    return `${key}${sep}${quote}${REDACTED}${quote}`;
  });
  return { text, count };
}

export function redactDeep(value, counter = null) {
  const state = counter ?? { count: 0 };
  if (typeof value === 'string') {
    const r = redactText(value);
    state.count += r.count;
    return r.text;
  }
  if (Array.isArray(value)) return value.map((item) => redactDeep(item, state));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const rk = redactText(k);
      state.count += rk.count;
      out[rk.text] = redactDeep(v, state);
    }
    return out;
  }
  return value;
}

export class Redactor {
  constructor() {
    this.count = 0;
  }

  text(input) {
    const r = redactText(input);
    this.count += r.count;
    return r.text;
  }

  deep(value) {
    const counter = { count: 0 };
    const out = redactDeep(value, counter);
    this.count += counter.count;
    return out;
  }
}
