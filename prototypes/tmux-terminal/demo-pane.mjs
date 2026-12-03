import { createInterface } from 'node:readline';

if (process.argv[2] === 'monitor') {
  console.log('Arcadia demo monitor');
  console.log('This pane updates every five seconds.');
  let heartbeat = 0;
  setInterval(() => console.log(`Heartbeat ${++heartbeat}  ${new Date().toLocaleTimeString('en-US')}`), 5000);
} else {
  const input = createInterface({ input: process.stdin, output: process.stdout, terminal: true, historySize: 0 });
  console.log('Arcadia demo console');
  console.log('Type help, ping, status, or clear.');
  input.setPrompt('demo> ');
  input.on('SIGINT', () => input.prompt());
  input.on('line', (line) => {
    switch (line.trim()) {
      case 'help': console.log('help · ping · status · clear'); break;
      case 'ping': console.log('pong — your keystrokes reached tmux'); break;
      case 'status': console.log('Session active · disposable demo'); break;
      case 'clear': process.stdout.write('\x1b[2J\x1b[H'); break;
      case '': break;
      default: console.log('Unknown demo command. Type help.');
    }
    input.prompt();
  });
  input.prompt();
}
