import net from 'net';

export type SentMail = { from: string; to: string[]; raw: string };

/** A mail server that takes every mail and keeps it. `refuse`: answers 550 to the next recipient. */
export async function startSmtp() {
  const mails: SentMail[] = [];
  const state = { refuse: false };
  const server = net.createServer(sock => {
    let mail: SentMail = { from: '', to: [], raw: '' };
    let data = false;
    let login = 0;
    let buf = '';
    const say = (s: string) => sock.write(s + '\r\n');
    sock.on('error', () => {});
    sock.on('data', chunk => {
      buf += chunk.toString('utf8');
      for (;;) {
        if (data) {
          const end = buf.indexOf('\r\n.\r\n');
          if (end < 0) return;
          mail.raw = buf.slice(0, end); buf = buf.slice(end + 5); data = false;
          mails.push(mail); mail = { from: '', to: [], raw: '' };
          say('250 2.0.0 taken');
          continue;
        }
        const nl = buf.indexOf('\r\n');
        if (nl < 0) return;
        const line = buf.slice(0, nl); buf = buf.slice(nl + 2);
        const cmd = line.toUpperCase();
        if (login > 0) { login--; say(login > 0 ? '334 UGFzc3dvcmQ6' : '235 ok'); }
        else if (cmd.startsWith('EHLO')) { say('250-mock'); say('250-8BITMIME'); say('250 AUTH PLAIN LOGIN'); }
        else if (cmd.startsWith('AUTH LOGIN')) { login = 2; say('334 VXNlcm5hbWU6'); }
        else if (cmd.startsWith('AUTH')) say('235 ok');
        else if (cmd.startsWith('MAIL FROM')) { mail.from = /<(.*?)>/.exec(line)?.[1] ?? ''; say('250 ok'); }
        else if (cmd.startsWith('RCPT TO')) {
          if (state.refuse) say('550 5.1.1 no such user');
          else { mail.to.push(/<(.*?)>/.exec(line)?.[1] ?? ''); say('250 ok'); }
        }
        else if (cmd === 'DATA') { data = true; say('354 go on'); }
        else if (cmd === 'QUIT') { say('221 bye'); sock.end(); }
        else say('250 ok');
      }
    });
    say('220 mock ready');
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  return { mails, state, port: (server.address() as net.AddressInfo).port, stop: () => new Promise<void>(r => server.close(() => r())) };
}

/** The text of one part of a mail (base64 and quoted-printable undone). */
export function partOf(raw: string, type: 'text/plain' | 'text/html'): string {
  const boundary = /boundary="?([^"\r\n;]+)"?/.exec(raw)?.[1];
  const parts = boundary ? raw.split(`--${boundary}`) : [raw];
  const p = parts.find(x => x.toLowerCase().includes(`content-type: ${type}`)) ?? '';
  const [head, ...rest] = p.replace(/^\r\n/, '').split('\r\n\r\n');
  const content = rest.join('\r\n\r\n');
  if (/base64/i.test(head)) return Buffer.from(content, 'base64').toString('utf8');
  if (/quoted-printable/i.test(head)) {
    const bytes = content.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
    return Buffer.from(bytes, 'latin1').toString('utf8');
  }
  return content;
}
