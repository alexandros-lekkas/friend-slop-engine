/** The one stylesheet of all menus, put into the page once. A game changes the look by setting the variables on :root. */
const CSS = `
:where(:root) { --ui-accent: #ffc45c; --ui-on-accent: #241703; --ui-ink: #fff; --ui-dim: #ffffffa6; --ui-board: #14151ad9; --ui-line: #ffffff24; --ui-round: 12px; --ui-font: 600 16px/1.2 system-ui, sans-serif; }
.ui-menu, .ui-cover, .ui-hints { font: var(--ui-font); color: var(--ui-ink); -webkit-user-select: none; user-select: none; }
.ui-menu { box-sizing: border-box; width: min(400px, 100vw); max-width: none; max-height: 100dvh; margin: auto; border: 0; overflow: auto; background: none;
  padding: max(16px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right)) max(16px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left)); }
.ui-menu:focus { outline: 0; }
.ui-menu::backdrop { background: #08090c8c; }
.ui-menu[open] { animation: ui-in .16s ease-out; }
.ui-board { display: grid; gap: 6px; padding: 16px; border-radius: calc(var(--ui-round) + 8px); background: var(--ui-board); }
.ui-button { box-sizing: border-box; width: 100%; min-height: 48px; padding: 0 20px; border: 0; border-radius: var(--ui-round); background: #ffffff1a; color: inherit; font: inherit; cursor: pointer; touch-action: manipulation; }
.ui-button:hover { background: #ffffff2b; }
.ui-button.ui-main, .ui-button[aria-pressed=true] { background: var(--ui-accent); color: var(--ui-on-accent); }
.ui-button:disabled { opacity: .45; cursor: default; }
.ui-row { display: grid; grid-template-columns: 84px 1fr; align-items: center; gap: 12px; min-height: 44px; margin: 0; padding: 0 4px; border: 0; }
.ui-row input[type=range] { width: 100%; height: 32px; margin: 0; accent-color: var(--ui-accent); cursor: pointer; touch-action: pan-y; }
.ui-row input[type=checkbox] { appearance: none; justify-self: end; box-sizing: border-box; width: 48px; height: 28px; margin: 0; padding: 3px; border-radius: 14px; background: #ffffff2e; cursor: pointer; }
.ui-row input[type=checkbox]::before { content: ''; display: block; width: 22px; height: 22px; border-radius: 50%; background: #fff; transition: transform .12s; }
.ui-row input[type=checkbox]:checked { background: var(--ui-accent); }
.ui-row input[type=checkbox]:checked::before { transform: translateX(20px); }
.ui-choice { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; padding: 3px; border-radius: var(--ui-round); background: #ffffff14; }
.ui-choice label { position: relative; display: grid; place-items: center; min-height: 34px; border-radius: calc(var(--ui-round) - 3px); font-size: 14px; color: var(--ui-dim); cursor: pointer; }
.ui-choice input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
.ui-choice label:has(:checked) { background: #ffffff2e; color: var(--ui-ink); }
.ui-button:focus-visible, .ui-row input:focus-visible, .ui-choice label:has(:focus-visible) { outline: 3px solid var(--ui-accent); outline-offset: 2px; }
.ui-button.ui-main:focus-visible { outline-color: var(--ui-ink); }
.ui-cover { position: fixed; inset: 0; z-index: 40; display: grid; place-content: center; justify-items: center; gap: 20px; background: var(--ui-cover, #14151a); transition: opacity .35s; }
.ui-cover.ui-out { opacity: 0; pointer-events: none; }
.ui-cover .ui-button { width: auto; min-width: 160px; }
.ui-bar { width: min(240px, 60vw); height: 6px; border-radius: 3px; overflow: hidden; background: var(--ui-line); }
.ui-bar i { display: block; height: 100%; border-radius: inherit; background: var(--ui-accent); transform: scaleX(0); transform-origin: left; transition: transform .2s linear; }
.ui-wait { width: 36px; height: 36px; box-sizing: border-box; border-radius: 50%; border: 4px solid var(--ui-line); border-top-color: var(--ui-accent); animation: ui-turn 1s linear infinite; }
.ui-hints { position: fixed; z-index: 10; left: 0; right: 0; bottom: max(28px, calc(env(safe-area-inset-bottom) + 12px)); display: flex; flex-wrap: wrap; justify-content: center; gap: 8px 20px; padding: 0 16px; pointer-events: none; text-shadow: 0 1px 4px #000c; }
.ui-hints.ui-touch { bottom: auto; top: max(84px, calc(env(safe-area-inset-top) + 72px)); }
.ui-hints span { display: inline-flex; align-items: center; gap: 6px; transition: opacity .3s; }
.ui-hints span.ui-out { opacity: 0; }
.ui-hints kbd { box-sizing: border-box; min-width: 28px; padding: 5px 8px; border-radius: 7px; background: var(--ui-board); font: inherit; font-size: 14px; text-align: center; text-shadow: none; }
.ui-hints svg { width: 26px; height: 26px; }
@keyframes ui-in { from { opacity: 0; transform: scale(.98); } }
@keyframes ui-turn { to { transform: rotate(1turn); } }
@media (prefers-reduced-motion: reduce) { .ui-menu[open], .ui-wait { animation: none; } .ui-cover, .ui-bar i, .ui-hints span, .ui-row input::before { transition: none !important; } }
`;

/** First in the head, so that whatever the game says about the same things wins. */
export function style(): void {
  if (document.getElementById('ui-style')) return;
  const sheet = document.createElement('style');
  sheet.id = 'ui-style';
  sheet.textContent = CSS;
  document.head.prepend(sheet);
}

export function make<K extends keyof HTMLElementTagNameMap>(tag: K, name = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (name) e.className = name;
  if (text) e.textContent = text;
  return e;
}

/** A button in the style of the menus. `main` is for the one thing most people want next. */
export function button(text: string, does: () => void, main = false): HTMLButtonElement {
  style();
  const b = make('button', main ? 'ui-button ui-main' : 'ui-button', text);
  b.type = 'button';
  b.onclick = does;
  return b;
}
