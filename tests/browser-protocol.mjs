import { EventEmitter } from 'node:events';
import { StringDecoder } from 'node:string_decoder';

/** Shared transport for the repository's sandboxed native Chrome gates. */
export class ChromeProtocol extends EventEmitter {
  constructor(process) {
    super();
    this.process = process;
    this.nextId = 0;
    this.pending = new Map();
    let buffer = '';
    const decoder = new StringDecoder('utf8');
    process.stdio[4].on('data', (chunk) => {
      buffer += decoder.write(chunk);
      let end;
      while ((end = buffer.indexOf('\0')) >= 0) {
        const message = JSON.parse(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
        if (message.id) {
          const waiting = this.pending.get(message.id);
          if (waiting) {
            clearTimeout(waiting.timer);
            this.pending.delete(message.id);
            if (message.error) waiting.reject(new Error(JSON.stringify(message.error)));
            else waiting.resolve(message.result);
          }
        } else this.emit(message.method, message.params, message.sessionId);
      }
    });
    process.on('exit', (code) => {
      for (const waiting of this.pending.values()) { clearTimeout(waiting.timer); waiting.reject(new Error(`Chrome exited: ${code}`)); }
      this.pending.clear();
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`Chrome command timed out: ${method}`)); }, 20000);
      this.pending.set(id, { resolve, reject, timer });
      this.process.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
    });
  }
  wait(method, sessionId) {
    return new Promise((resolve, reject) => {
      const handler = (params, session) => {
        if (session !== sessionId) return;
        clearTimeout(timer); this.off(method, handler); resolve(params);
      };
      const timer = setTimeout(() => { this.off(method, handler); reject(new Error(`Chrome event timed out: ${method}`)); }, 20000);
      this.on(method, handler);
    });
  }
}
