import axios from 'axios'

if (!axios.__friendlyInterceptorInstalled) {
  axios.__friendlyInterceptorInstalled = true;
  axios.interceptors.request.use((config) => {
    const data = config?.data;
    let bodyBytes = 0;
    if (typeof data === 'string') {
      bodyBytes = new Blob([data]).size;
    } else if (typeof FormData !== 'undefined' && data instanceof FormData) {
      for (const val of data.values()) {
        bodyBytes += (val && typeof val === 'object' && typeof val.size === 'number') ? val.size : new Blob([String(val)]).size;
      }
    } else if (data && typeof data === 'object') {
      try { bodyBytes = new Blob([JSON.stringify(data)]).size; } catch (_) {}
    }
    config.__reqBytes = bodyBytes;
    config.__hasFile = (typeof FormData !== 'undefined' && data instanceof FormData) || bodyBytes > 4 * 1024 * 1024;
    if (bodyBytes > 5.5 * 1024 * 1024) {
      const sizeErr = new Error('This file exceeds the 6 MB upload limit and cannot be accepted. Please upload a smaller file.');
      sizeErr.__isSizeLimitError = true;
      return Promise.reject(sizeErr);
    }
    return config;
  });
  axios.interceptors.response.use(
    (response) => {
      if (typeof response.data === 'string') {
        const trimmed = response.data.trim().toLowerCase();
        if (trimmed.startsWith('<!doctype') || trimmed.startsWith('<html')) {
          return Promise.reject(new Error('API gateway returned HTML instead of JSON. Check API routing or CloudFront configuration.'));
        }
      }
      return response;
    },
    (err) => {
      if (err && err.__isSizeLimitError) {
        return Promise.reject(err);
      }
      if (err && err.code === 'ECONNABORTED') {
        err.message = 'Request timed out after 60s. Try a smaller document or retry.';
        return Promise.reject(err);
      }
      if (!err || !err.response) {
        const offline = typeof navigator !== 'undefined' && !navigator.onLine;
        const isLargeFile = Boolean(err?.config?.__hasFile);
        const msg = offline
          ? 'No internet connection. Please check your network and retry.'
          : isLargeFile
          ? 'This file exceeds the 6 MB upload limit and cannot be accepted. Please upload a smaller file.'
          : 'Unable to connect right now. Please check your internet connection and try again.';
        return Promise.reject(new Error(msg));
      }
      const { status, data } = err.response;
      if (typeof data === 'string' && (data.trim().toLowerCase().startsWith('<!doctype') || data.trim().toLowerCase().startsWith('<html'))) {
        return Promise.reject(new Error(`API gateway returned HTML instead of JSON (HTTP ${status}). Check API routing.`));
      }
      if (status === 413) {
        return Promise.reject(new Error((data && data.message) || 'Payload too large (HTTP 413): File or text exceeds the 6 MB / 60,000-character safety limit.'));
      }
      if (status === 429) {
        return Promise.reject(new Error('Rate limit reached (HTTP 429): Too many rapid requests (5 RPS / 10 burst limit). Please wait a few seconds and retry.'));
      }
      if (status === 502 || status === 504) {
        return Promise.reject(new Error(`Gateway timeout / temporary backend error (HTTP ${status}): Processing exceeded the 29s API Gateway limit. Try a smaller document or retry.`));
      }
      if (data && typeof data === 'object') {
        const rd = data.rejection_details;
        if (rd && (rd.title || rd.reason)) {
          return Promise.reject(new Error(`${rd.title || 'Blocked by Guardrail'}: ${rd.reason || data.message || ''}`.trim()));
        }
        if (data.detail || data.message) {
          return Promise.reject(new Error(data.detail || data.message));
        }
      }
      return Promise.reject(new Error(`Request failed (HTTP ${status})`));
    }
  );
}

const API_BASE = import.meta.env.VITE_API_BASE || ''

export async function tagContent({ file, text, conversationHistory = [] }) {
  const formData = new FormData()
  if (file) {
    formData.append('file', file)
  }
  if (text) {
    formData.append('text', text)
  }
  formData.append('conversation_history', JSON.stringify(conversationHistory))

  const response = await axios.post(`${API_BASE}/api/tag`, formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 60000,
  })

  return response.data
}

export function toViewerDoc(meta) {
  if (!meta) return null
  const abs = u => (u ? (u.startsWith('http') ? u : `${API_BASE}${u}`) : null)

  const viewUrl = abs(meta.view_url || meta.viewUrl)
  const downloadUrl = abs(meta.url || meta.downloadUrl)

  return {
    name: meta.filename || meta.name || 'Document',
    viewUrl: viewUrl,
    downloadUrl: downloadUrl,
    preview: meta.preview || '',
    rawMeta: meta
  }
}
