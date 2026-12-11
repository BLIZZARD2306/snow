// Safe outgoing requests, shared by tools and MCP servers. Only public internet addresses: no local network,
// private hosts or odd ports, and every redirect hop is checked again.

export function publicUrl(value: string, httpsOnly = false): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw Error('That is not a valid web address.'); }
  const host = url.hostname.toLowerCase();
  if (!(url.protocol === 'https:' || (!httpsOnly && url.protocol === 'http:'))) throw Error(httpsOnly ? 'Use an https:// address.' : 'Use an http(s):// address.');
  if (url.username || url.password) throw Error('Addresses with a username or password are not allowed.');
  if (!host.includes('.') || /^[\d.]+$/.test(host) || host.includes(':') || host.startsWith('[')) throw Error('Use a public domain name, not an IP address or local host.');
  if (/(^|\.)(localhost|local|internal|intranet|lan|home|corp|test|invalid|arpa)$/.test(host)) throw Error('Local and private network addresses are not allowed.');
  if (url.port && !['80', '443'].includes(url.port)) throw Error('Only the standard web ports are allowed.');
  return url;
}

export async function fetchPublic(input: string, init: RequestInit = {}, httpsOnly = false, timeoutMs = 15000): Promise<Response> {
  let url = publicUrl(input, httpsOnly);
  for (let hop = 0; hop < 4; hop++) {
    const response = await fetch(url.toString(), {...init, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs)});
    const next = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
    if (!next) return response;
    url = publicUrl(new URL(next, url).toString(), httpsOnly); // every redirect hop is re-checked
  }
  throw Error('Too many redirects.');
}
