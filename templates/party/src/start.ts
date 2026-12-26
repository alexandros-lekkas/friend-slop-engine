// How a game with friends begins: a name, then a room of one's own or a friend's, by link or by code.
// The room calls `start` again when the host has left and somebody else goes on: the same game, another session.
import './party.css';
import { solo, testing, expose } from 'friend-slop-engine';
import { Room, Voice, cleanCode, type Closed } from 'friend-slop-engine/party';
import { button, slider } from 'friend-slop-engine/ui';
import { LOOKS } from './figure.ts';
import type { Page } from './main.ts';
import { server } from './server.ts';
import { rules, type Act, type Event, type GardenWorld } from './rules.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const remember = (name?: string) => { try { if (name === undefined) return localStorage.getItem('name') ?? ''; localStorage.setItem('name', name); } catch { /* Blocked: it is asked again next time. */ } return name ?? ''; };

export function start({ play, stage, controls, sound, settings, extra }: Page): void {
  const form = $<HTMLFormElement>('start'), name = $<HTMLInputElement>('name'), code = $<HTMLInputElement>('code');
  let room: Room<GardenWorld, Act, Event> | undefined, voice: Voice | undefined;
  name.value = remember();
  /** A link is the page's address with the code behind #. The server never sees that part. */
  const invited = () => { const c = cleanCode(location.hash.slice(1)); return c.length === 5 ? c : ''; };
  const face = () => { $('play').textContent = invited() ? 'Join' : 'Play'; code.hidden = !!invited(); };
  addEventListener('hashchange', face);

  const enter = (join: string) => {
    const me = { name: name.value.trim() || 'Guest', look: 0 };
    form.hidden = true;
    const on = {
      start: (session: Parameters<Page['play']>[0]) => {
        history.replaceState(null, '', `#${room!.code}`);
        spot.textContent = room!.code;
        play(session, true);
      },
      closed: (why: string, _kind: Closed) => {
        voice?.close();
        voice = room = undefined;
        history.replaceState(null, '', location.pathname + location.search);
        play();
        controls.unlock();
        $('why').textContent = why;
        form.hidden = false;
        face();
      },
      // Voices need the sound of the page, which there is after the first click.
      stream: (id: number, stream: MediaStream) => sound.onOpen((ctx) => (voice ??= new Voice(ctx, { out: friends(ctx) })).add(id, stream)),
      gone: (id: number) => voice?.drop(id),
    };
    room = join ? Room.join(join, rules, me, on, { server }) : Room.create(rules, me, on, { server });
    expose({ room });
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    remember(name.value.trim());
    $('why').textContent = '';
    sound.resume();
    enter(invited() || cleanCode(code.value));
    void controls.lock();
  };

  // --- In the pause menu ---
  let loud: GainNode | undefined;
  const friends = (ctx: AudioContext) => {
    if (loud) return loud;
    loud = new GainNode(ctx, { gain: settings.now.voices });
    loud.connect(new DynamicsCompressorNode(ctx, { threshold: -10, ratio: 12 })).connect(ctx.destination);
    settings.on((s) => { loud!.gain.value = s.voices; });
    return loud;
  };
  const spot = document.createElement('div');
  spot.className = 'room';
  const invite = button('Invite', async () => {
    const url = location.href;
    if (controls.touch && navigator.share) return void navigator.share({ url }).catch(() => undefined);
    const copied = await navigator.clipboard.writeText(url).then(() => true, () => false);
    invite.textContent = copied ? 'Link copied' : 'Send the code';
    setTimeout(() => { invite.textContent = 'Invite'; }, 1800);
  });
  const talk = button('Voice', () => sound.onOpen(async (ctx) => {
    if (!room) return;
    voice ??= new Voice(ctx, { out: friends(ctx) });
    if (voice.on) voice.turnOff(); else await voice.turnOn(room);
    talk.textContent = voice?.problem ? 'No microphone' : 'Voice';
    talk.ariaPressed = String(!!voice?.on);
  }));
  talk.ariaPressed = 'false';
  const leave = button('Leave', () => room?.close());
  leave.classList.add('leave');
  extra.append(spot, invite, talk, leave, slider(settings, 'voices', 'Friends'));
  extra.lastElementChild!.classList.add('leave');

  // --- Who is here ---
  let shown = '';
  stage.onFrame(() => {
    const session = room?.session;
    if (!session) return;
    const talking = voice?.frame(session.poses, session.me);
    sound.beneath(talking?.size ? 0.45 : 1);
    let key = '';
    for (const p of session.world.players) if (p.here) key += `${p.id} ${p.name} ${p.found} ${talking?.has(p.id) ? 1 : 0}\n`;
    if (key === shown) return;
    shown = key;
    $('who').replaceChildren(...session.world.players.filter((p) => p.here).map((p) => {
      const li = document.createElement('li'), dot = document.createElement('i');
      dot.style.setProperty('--coat', `#${LOOKS[p.id % LOOKS.length][0].toString(16).padStart(6, '0')}`);
      li.classList.toggle('talks', !!talking?.has(p.id));
      li.append(dot, `${p.name} ${p.found || ''}`);
      return li;
    }));
  });

  face();
  // For scripts: `?test` plays alone, `?test&host` opens a room, `?test#CODE` joins one.
  if (!testing()) form.hidden = false;
  else if (invited() || new URLSearchParams(location.search).has('host')) enter(invited());
  else play(solo(rules));
}
