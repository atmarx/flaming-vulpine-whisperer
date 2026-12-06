// Unit checks for echo.js: which answers count as the vocabulary read back.
import { createRequire } from 'node:module';
const { echoReason } = createRequire(import.meta.url)('../echo.js');

const VOCAB = 'Siobhan, Nguyen, Kubernetes, PostgreSQL, Grafana';
const SERVER_LIST = 'Proxmox, TrueNAS, Tailscale, Gitea, Qdrant, Caddy, Traefik, Jellyfin, Home Assistant, Frigate.';

let fails = 0;
function check(name, got, want) {
    const ok = got === want;
    if (!ok) fails++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
}

check('whole vocabulary read back', echoReason('Siobhan, Nguyen, Kubernetes, PostgreSQL, Grafana.', VOCAB, true), 'vocabulary echo');
check('part of it, other case and punctuation', echoReason('siobhan nguyen; KUBERNETES', VOCAB, true), 'vocabulary echo');
check('the final gets the vocabulary check too', echoReason('Siobhan, Nguyen, Kubernetes, PostgreSQL, Grafana', VOCAB, false), 'vocabulary echo');
check('one name on its own is speech', echoReason('Siobhan.', VOCAB, true), '');
check('two names, one of them not in the list', echoReason('Siobhan, Bob', VOCAB, true), '');
check('commas dropped, one stray word', echoReason('Siobhan Nguyen Kubernetes PostgreSQL Grafana and', VOCAB, true), 'vocabulary echo');
check('a full name said on its own', echoReason('Siobhan Nguyen.', VOCAB, false), '');
check('a sentence using vocabulary words', echoReason('Siobhan, can you check Grafana, then ping Nguyen?', VOCAB, false), '');
check('plain speech', echoReason('And so, my fellow Americans.', VOCAB, true), '');
check("a server's own list, live", echoReason(SERVER_LIST, VOCAB, true), 'list echo');
check("a server's own list, final, kept", echoReason(SERVER_LIST, VOCAB, false), '');
check('a dictated shopping list survives the final', echoReason('Eggs, milk, bread, butter, apples, rice, coffee, and oat milk.', '', false), '');
check('a list with sentences is speech', echoReason('First, eggs. Then milk, bread, butter, apples, rice, coffee, tea, jam.', '', true), '');
check('no vocabulary set: only the list check', echoReason('Siobhan, Nguyen, Kubernetes', '', true), '');
check('fewer than three words is never an echo', echoReason('Siobhan, Nguyen.', 'Siobhan, Nguyen', true), '');
check('a one-word vocabulary never matches', echoReason('Siobhan', 'Siobhan', true), '');
check('vocabulary on separate lines', echoReason('Kubernetes, PostgreSQL, Grafana', 'Kubernetes\nPostgreSQL\nGrafana', true), 'vocabulary echo');

if (fails) { console.log(`${fails} failed`); process.exit(1); }
console.log('all echo checks passed');
