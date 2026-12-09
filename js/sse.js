/**
 * Parser for A1Ai's /v1/chat/stream, which sends one JSON event per
 * `data:` line and ends with `data: [DONE]`. Network chunks split lines (and
 * JSON) at arbitrary points, so this buffers until a full line arrives.
 */
export function createSseParser(onEvent) {
  let buffer = '';
  let done = false;
  return {
    /** Feed decoded text. Returns true once [DONE] has been seen. */
    push(text) {
      if (done) return true;
      buffer += text;
      let nl;
      while ((nl = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line.startsWith('data:')) continue; // comments such as ": ping"
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') {
          done = true;
          return true;
        }
        try {
          onEvent(JSON.parse(payload));
        } catch {
          /* a malformed frame is skipped, not fatal */
        }
      }
      return false;
    },
  };
}
