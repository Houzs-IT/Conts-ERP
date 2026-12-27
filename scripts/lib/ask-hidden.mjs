// Reads one line from the terminal without echoing it (piped input: one answer per line). Never logged or written.
let piped = null;
async function pipedLine() {
  if (!piped) {
    let text = '';
    for await (const chunk of process.stdin) text += chunk;
    piped = text.split(/\r?\n/);
  }
  return piped.shift() ?? '';
}

export function askHidden(question) {
  return new Promise((resolve, reject) => {
    const { stdin, stdout } = process;
    if (!stdin.isTTY) { stdout.write(question + '\n'); pipedLine().then(resolve, reject); return; }
    stdout.write(question);
    stdin.setRawMode(true); stdin.resume(); stdin.setEncoding('utf8');
    let value = '';
    const done = (fn) => { stdin.setRawMode(false); stdin.pause(); stdin.removeListener('data', onData); stdout.write('\n'); fn(); };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return done(() => resolve(value));
        if (ch === '\u0003') return done(() => reject(new Error('Cancelled. Nothing was changed.')));
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else if (ch >= ' ') value += ch;
      }
    };
    stdin.on('data', onData);
  });
}
