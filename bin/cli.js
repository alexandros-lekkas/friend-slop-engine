#!/usr/bin/env node
/** The command line. Each command is a file of its own and is loaded only when it is asked for. */
import { Stop, own } from './util.js';

const HELP = `${own.name} ${own.version}

  new <folder>       a new game        --party --cloudflare --no-install --engine <version or .tgz>
  add <part>         party or cloudflare, to a game that exists        --keep
  look               pictures from every viewpoint, speed and errors
                     --phone --quality low|medium|high --shots a,b --built --query a=1 --url <address> --software
  bench              speed with and without one part of the engine
                     --without still,lod,shadow,settle,warm,governor --shot <name> --rounds 3 --seconds 3 --phone --dev --url <address>
  party              two browsers play together, and the host leaves        --crash --built --url <address> --key w
  people             pictures of the whole cast, every emote, movement and face, and thirty strangers
                     cast acts moves faces strangers --who sailor,7 --seed 100 --quality low
  help

look, bench, party, people, new and add print JSON with --json, and end with 1 when something is wrong.
look and people save their pictures in .shots. --built looks at a build, under the headers it will have when it is live.`;

const COMMANDS = {
  new: async () => (await import('./new.js')).make,
  add: async () => (await import('./new.js')).add,
  look: async () => (await import('./look.js')).look,
  bench: async () => (await import('./bench.js')).bench,
  people: async () => (await import('./people.js')).people,
  party: async () => (await import('./party.js')).party,
};

const [name = 'help', ...rest] = process.argv.slice(2);
if (/^(help|-h|--help)$/.test(name) || rest.includes('--help')) console.log(HELP);
else if (/^(-v|--version)$/.test(name)) console.log(own.version);
else if (!Object.hasOwn(COMMANDS, name)) {
  console.error(`There is no command "${name}".\n\n${HELP}`);
  process.exitCode = 1;
} else {
  try {
    process.exitCode = await (await COMMANDS[name]())(rest);
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    if (rest.includes('--json')) console.log(JSON.stringify({ ok: false, error: e.message }));
    else console.error(e.message);
    process.exitCode = 1;
  }
  // Vite and Chrome are closed by now. Whatever still holds the process open is not worth waiting for.
  setTimeout(() => process.exit(), 2000).unref();
}
