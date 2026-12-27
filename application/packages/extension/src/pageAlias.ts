// The popup and Save open tabs group plain anchors, but fragments that
// carry application state can identify separate pages on the same site.
export function pageAlias(url: URL): string {
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const port = url.port ? ':' + url.port : '';
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const route = url.hash.startsWith('#!') || /[/?=&]/.test(url.hash) ? url.hash : '';
  return host + port + path + url.search + route;
}
