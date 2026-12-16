/** Only exact, evidenced fixture/intentional/baseline messages are excluded. */
export function classifyRetainedConsoleErrors(messages,{backendPort,baselineOptionUnchanged=false,verifiedResetWindows401=false}={}){
  const known=[],unexpected=[];
  for(const message of messages){
    const text=message.text;let reason=null;
    const websocket=/^WebSocket connection to '([^']+)' failed: Error during WebSocket handshake: Unexpected response code: 404$/.exec(text);
    if(websocket){try{const url=new URL(websocket[1]);if(['localhost','127.0.0.1'].includes(url.hostname)&&url.port===String(backendPort)&&url.pathname==='/realtime/v1/websocket'&&url.searchParams.get('apikey')==='isolated-notification-anon')reason='owned-fixture-has-no-Realtime-server';}catch{/* Any other URL is unexpected. */}}
    if(text==='Failed to load resource: net::ERR_FAILED'&&message.phase==='expected-preview-network-failure')reason='intentional-preview-transport-abort';
    if(text==='Failed to load resource: the server responded with a status of 401 (Unauthorized)'&&verifiedResetWindows401)reason='verified-late-reset-Windows-prompt-401';
    if(text==='Cannot infer the option value of complex children. Pass a `value` prop or use a plain string as children to <option>.'&&baselineOptionUnchanged)reason='unchanged-baseline-Staff-loading-option-warning';
    (reason?known:unexpected).push(reason?{...message,reason}:message);
  }
  return{known,unexpected,counts:Object.fromEntries([...new Set(known.map(message=>message.reason))].map(reason=>[reason,known.filter(message=>message.reason===reason).length]))};
}
