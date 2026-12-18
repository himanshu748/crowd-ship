export const SANDBOX_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:";

export const SANDBOX_MESSAGE_SOURCE = "crowdship-sandbox";

const REPORTER_SCRIPT = `<script>(function(){function send(m){try{parent.postMessage({source:"${SANDBOX_MESSAGE_SOURCE}",type:"error",message:String(m).slice(0,500)},"*")}catch(e){}}window.addEventListener("error",function(e){send(e.message||"Script error")});window.addEventListener("unhandledrejection",function(e){var r=e.reason;send((r&&r.message)||String(r||"Unhandled rejection"))});try{parent.postMessage({source:"${SANDBOX_MESSAGE_SOURCE}",type:"ready"},"*")}catch(e){}})();</script>`;

const CSP_META = `<meta http-equiv="Content-Security-Policy" content="${SANDBOX_CSP}">`;

/**
 * Inject the CSP meta tag and error reporter into an app's HTML.
 * The reporter is placed first in <head> so it catches errors from all later scripts.
 */
export function injectSandbox(html: string): string {
  const head = CSP_META + REPORTER_SCRIPT;

  const headOpen = /<head\b[^>]*>/i.exec(html);
  if (headOpen && headOpen.index !== undefined) {
    const at = headOpen.index + headOpen[0].length;
    return html.slice(0, at) + head + html.slice(at);
  }

  const htmlOpen = /<html\b[^>]*>/i.exec(html);
  if (htmlOpen && htmlOpen.index !== undefined) {
    const at = htmlOpen.index + htmlOpen[0].length;
    return html.slice(0, at) + `<head>${head}</head>` + html.slice(at);
  }

  return head + html;
}
